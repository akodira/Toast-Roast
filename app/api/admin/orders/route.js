export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { getDb, logActivity, withTransaction } from "@/lib/db";
import { phoneKey, PHONE_KEY_SQL } from "@/lib/phone";
import { requireSection } from "@/lib/auth";

const round = (n) => Math.round(n * 100) / 100;

// Staff-side order creation — same order-building logic as the public
// /api/orders POST, but for a table staff is standing next to: no table PIN
// required (the staff member is already authenticated via their admin
// session, which is the real security boundary here), and the table must
// already be occupied (registered by a customer) so the order has somewhere
// to attach. This creates a brand-new order, exactly like the customer
// placing it themselves would — it never edits an existing order's lines,
// so the immutable-ticket / invoice-math assumption elsewhere is untouched.
export async function POST(req) {
  const session = await requireSection("orders");
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  const { tableId, items } = body;
  if (!tableId) return NextResponse.json({ error: "Please select a table." }, { status: 400 });
  if (!Array.isArray(items) || items.length === 0)
    return NextResponse.json({ error: "Add at least one item." }, { status: 400 });

  const db = await getDb();
  const table = await db.prepare("SELECT * FROM Tables WHERE TableId=$1 AND IsActive=true").get(tableId);
  if (!table) return NextResponse.json({ error: "Table not found." }, { status: 404 });
  if (!table.OccupiedBy) return NextResponse.json({ error: "This table isn't registered to a customer yet — register it from /portal or Tables first." }, { status: 400 });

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
    // Same find-or-create-by-phone-key identity rule the public flow uses,
    // so a staff-entered order lands on the exact same Customer row the
    // registered guest's own orders do.
    const existing = await tdb.prepare(`SELECT CustomerId, Name FROM Customers WHERE ${PHONE_KEY_SQL("Telephone")} = $1 ORDER BY CustomerId DESC LIMIT 1`)
      .get(phoneKey(table.OccupiedBy));
    let customerId;
    if (existing) {
      customerId = existing.CustomerId;
    } else {
      customerId = (await tdb.prepare("INSERT INTO Customers (Name,Telephone) VALUES ($1,$2) RETURNING CustomerId AS id")
        .run(table.OccupiedName || "Guest", table.OccupiedBy)).lastInsertRowid;
    }
    const ord = await tdb.prepare(`INSERT INTO Orders (OrderNumber,CustomerId,TableNumber,Subtotal,TaxPercent,TaxAmount,ServicePercent,ServiceAmount,GrandTotal,Status,ReceivedAt,BranchId)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'Received',NOW(),$10) RETURNING OrderId AS id`)
      .run(orderNumber, customerId, table.Name, subtotal, taxP, taxAmount, svcP, serviceAmount, grandTotal, table.BranchId ?? null);
    for (const l of lines) {
      await tdb.prepare("INSERT INTO OrderDetails (OrderId,MenuItemId,ItemName,UnitPrice,Quantity,LineTotal) VALUES ($1,$2,$3,$4,$5,$6)")
        .run(ord.lastInsertRowid, l.id, l.name, l.price, l.qty, l.total);
    }
    await tdb.prepare(`INSERT INTO Invoices (TableId,CustomerId,OccupiedAt,BranchId) VALUES ($1,$2,$3,$4)
      ON CONFLICT (TableId,CustomerId,OccupiedAt) DO NOTHING`).run(table.TableId, customerId, table.OccupiedAt, table.BranchId ?? null);
    return ord.lastInsertRowid;
  });

  await logActivity(Number(session.sub), "ORDER_CREATE_STAFF", `${orderNumber} for table ${table.Name} (staff-entered, no PIN)`);
  return NextResponse.json({ ok: true, orderNumber });
}
