export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { getDb, logActivity, withTransaction } from "@/lib/db";
import { phonesMatch } from "@/lib/phone";
import { checkTablePin } from "@/lib/pin";

const round = (n) => Math.round(n * 100) / 100;

// Public: remove a single line item from an order the customer already
// submitted — and, since the Invoice screens always recompute their totals
// live from OrderDetails (never a cached invoice total), removing the row
// here is all that's needed for the item to disappear from the invoice too.
//
// Only allowed while the order is still "Received" — once the kitchen moves
// it to "Preparing" it's too late to un-cook something, so cancellation is
// deliberately locked at that point (matches the same immutable-ticket rule
// the rest of the app relies on for billing).
//
// Same two-factor security as placing an order: the table must be
// registered to this phone number, AND the table PIN must be supplied.
export async function DELETE(req, { params }) {
  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  const { telephone, pin } = body;
  if (!telephone) return NextResponse.json({ error: "Telephone is required." }, { status: 400 });

  const db = await getDb();
  const orderId = Number(params.orderId);
  const detailId = Number(params.detailId);

  const order = await db.prepare(
    "SELECT OrderId, TableNumber, Status, TaxPercent, ServicePercent FROM Orders WHERE OrderId=$1"
  ).get(orderId);
  if (!order) return NextResponse.json({ error: "Order not found." }, { status: 404 });
  if (order.Status !== "Received")
    return NextResponse.json({ error: "This item can no longer be removed — the kitchen has already started this order." }, { status: 409 });

  const table = await db.prepare("SELECT TableId, OccupiedBy FROM Tables WHERE Name=$1 AND IsActive=true").get(order.TableNumber);
  if (!table || !table.OccupiedBy || !phonesMatch(table.OccupiedBy, telephone))
    return NextResponse.json({ error: "This table isn't registered to your phone number." }, { status: 403 });

  const pinCheck = await checkTablePin(db, table.TableId, pin);
  if (!pinCheck.ok) return NextResponse.json({ error: pinCheck.error }, { status: pinCheck.status });

  const detail = await db.prepare("SELECT OrderDetailId, ItemName FROM OrderDetails WHERE OrderDetailId=$1 AND OrderId=$2").get(detailId, orderId);
  if (!detail) return NextResponse.json({ error: "Item not found on this order." }, { status: 404 });

  let cancelled = false;
  await withTransaction(async (tdb) => {
    await tdb.prepare("DELETE FROM OrderDetails WHERE OrderDetailId=$1").run(detailId);
    const remaining = await tdb.prepare("SELECT * FROM OrderDetails WHERE OrderId=$1").all(orderId);

    if (remaining.length === 0) {
      // Nothing left on this ticket — cancel it outright rather than leave
      // an empty active order sitting around. Invoices already exclude
      // Cancelled orders entirely, so this keeps billing consistent.
      await tdb.prepare("UPDATE Orders SET Status='Cancelled', Subtotal=0, TaxAmount=0, ServiceAmount=0, GrandTotal=0 WHERE OrderId=$1").run(orderId);
      cancelled = true;
    } else {
      const subtotal = round(remaining.reduce((s, d) => s + Number(d.LineTotal), 0));
      const taxAmount = round(subtotal * order.TaxPercent / 100);
      const serviceAmount = round(subtotal * order.ServicePercent / 100);
      const grandTotal = round(subtotal + taxAmount + serviceAmount);
      await tdb.prepare("UPDATE Orders SET Subtotal=$1, TaxAmount=$2, ServiceAmount=$3, GrandTotal=$4 WHERE OrderId=$5")
        .run(subtotal, taxAmount, serviceAmount, grandTotal, orderId);
    }
  });

  await logActivity(null, "ORDER_ITEM_REMOVED", `Order #${orderId}: removed "${detail.ItemName}"${cancelled ? " (order auto-cancelled, no items left)" : ""}`);
  return NextResponse.json({ ok: true, orderCancelled: cancelled });
}
