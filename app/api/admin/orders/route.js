export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { getDb, logActivity, withTransaction } from "@/lib/db";
import { phoneKey, PHONE_KEY_SQL } from "@/lib/phone";
import { generatePin, hashPin } from "@/lib/pin";
import { requireSection } from "@/lib/auth";

const round = (n) => Math.round(n * 100) / 100;

// Staff-side order creation. Its own permission section ("staff_orders") —
// separate from the general "orders" section — so it can be granted to
// specific staff individually rather than following the Orders default.
//
// No table PIN is required: the staff member's own admin session is the
// security boundary here, same as any other back-office action.
//
// Works for a table that's ALREADY registered (attaches to the existing
// customer), or one that ISN'T (registers it on the spot, exactly like a
// customer claiming it themselves at /portal — same PIN generation, so the
// table still has a working PIN for the guest's own future self-service
// orders/joins). Either way this creates a brand-new order; it never edits
// an existing order's lines, so the immutable-ticket / invoice-math
// assumption elsewhere is untouched.
export async function POST(req) {
  const session = await requireSection("staff_orders");
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  const { tableId, items, name, phone } = body;
  if (!tableId) return NextResponse.json({ error: "Please select a table." }, { status: 400 });
  if (!Array.isArray(items) || items.length === 0)
    return NextResponse.json({ error: "Add at least one item." }, { status: 400 });

  const db = await getDb();
  const table = await db.prepare("SELECT * FROM Tables WHERE TableId=$1 AND IsActive=true").get(tableId);
  if (!table) return NextResponse.json({ error: "Table not found." }, { status: 404 });

  let occupiedBy = table.OccupiedBy, occupiedName = table.OccupiedName, occupiedAt = table.OccupiedAt;
  let newPin = null;

  if (!occupiedBy) {
    // Table is free — register it now, same as a customer claiming it.
    if (!name?.trim() || !phone?.trim())
      return NextResponse.json({ error: "This table isn't registered yet — enter the customer's name and phone to register it." }, { status: 400 });
    if (!/^[\d+\-\s()]{7,}$/.test(phone))
      return NextResponse.json({ error: "Please enter a valid phone number." }, { status: 400 });

    newPin = generatePin();
    const pinHash = await hashPin(newPin);
    const r = await db.prepare(`UPDATE Tables
        SET OccupiedBy=$1, OccupiedName=$2, OccupiedAt=NOW(), PinHash=$3, PinAttempts=0, PinLockedUntil=NULL
      WHERE TableId=$4 AND IsActive=true AND OccupiedBy IS NULL`)
      .run(phone.trim(), name.trim(), pinHash, tableId);
    if (!r.changes) return NextResponse.json({ error: "That table was just taken — please pick it again." }, { status: 409 });

    occupiedBy = phone.trim(); occupiedName = name.trim();
    occupiedAt = (await db.prepare("SELECT OccupiedAt FROM Tables WHERE TableId=$1").get(tableId)).OccupiedAt;
  }

  const settingsRows = await db.prepare("SELECT * FROM Settings").all();
  const settings = Object.fromEntries(settingsRows.map(s => [s.SettingKey, s.SettingValue]));
  const taxP = parseFloat(settings.tax_percent || "14");
  const svcP = parseFloat(settings.service_percent || "12");

  // Server-side price lookup — never trust client prices
  const lines = [];
  for (const it of items) {
    const qty = parseInt(it.quantity, 10);
    if (!qty || qty < 1 || qty > 99) return NextResponse.json({ error: "Invalid quantity." }, { status: 400 });
    const row = await db.prepare("SELECT * FROM MenuItems WHERE MenuItemId=$1 AND IsActive=true AND IsAvailable=true").get(it.menuItemId);
    if (!row) return NextResponse.json({ error: "One of the items is no longer available." }, { status: 400 });
    lines.push({ id: row.MenuItemId, name: row.Name, price: row.Price, qty, total: round(row.Price * qty) });
  }
  const subtotal = round(lines.reduce((s, l) => s + l.total, 0));
  const taxAmount = round(subtotal * taxP / 100);
  const serviceAmount = round(subtotal * svcP / 100);
  const grandTotal = round(subtotal + taxAmount + serviceAmount);
  const orderNumber = "TR-" + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 90 + 10);

  await withTransaction(async (tdb) => {
    const existing = await tdb.prepare(`SELECT CustomerId, Name FROM Customers WHERE ${PHONE_KEY_SQL("Telephone")} = $1 ORDER BY CustomerId DESC LIMIT 1`)
      .get(phoneKey(occupiedBy));
    let customerId;
    if (existing) {
      customerId = existing.CustomerId;
    } else {
      customerId = (await tdb.prepare("INSERT INTO Customers (Name,Telephone) VALUES ($1,$2) RETURNING CustomerId AS id")
        .run(occupiedName || "Guest", occupiedBy)).lastInsertRowid;
    }
    const ord = await tdb.prepare(`INSERT INTO Orders (OrderNumber,CustomerId,TableNumber,Subtotal,TaxPercent,TaxAmount,ServicePercent,ServiceAmount,GrandTotal,Status,ReceivedAt,BranchId)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Received',NOW(),$10) RETURNING OrderId AS id`)
      .run(orderNumber, customerId, table.Name, subtotal, taxP, taxAmount, svcP, serviceAmount, grandTotal, table.BranchId ?? null);
    for (const l of lines) {
      await tdb.prepare("INSERT INTO OrderDetails (OrderId,MenuItemId,ItemName,UnitPrice,Quantity,LineTotal) VALUES ($1,$2,$3,$4,$5,$6)")
        .run(ord.lastInsertRowid, l.id, l.name, l.price, l.qty, l.total);
    }
    await tdb.prepare(`INSERT INTO Invoices (TableId,CustomerId,OccupiedAt,BranchId) VALUES ($1,$2,$3,$4)
      ON CONFLICT (TableId,CustomerId,OccupiedAt) DO NOTHING`).run(table.TableId, customerId, occupiedAt, table.BranchId ?? null);
    return ord.lastInsertRowid;
  });

  await logActivity(Number(session.sub), "ORDER_CREATE_STAFF", `${orderNumber} for table ${table.Name} (staff-entered, no PIN)${newPin ? " — table newly registered" : ""}`);
  return NextResponse.json({ ok: true, orderNumber, pin: newPin });
}
