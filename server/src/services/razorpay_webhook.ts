// Razorpay webhooks (dashboard -> Account & Settings -> Webhooks), received at POST /api/webhooks/razorpay.
// Subscribe to: payment.captured, order.paid. The signature is checked in app.ts before this runs.
//
// A captured payment settles its order exactly like the browser callback does, so the order is
// marked paid even if the buyer closed the tab. If the order can no longer be paid (it was cancelled
// for non-payment, or a retry replaced this Razorpay order), the money is refunded straight away.

import { type Database, utcnow } from "../db.js";
import { settlePayment } from "./commerce.js";
import type { PaymentGateway } from "./payments.js";

interface RazorpayEvent {
  event?: string;
  payload?: { payment?: { entity?: { id?: string; order_id?: string | null; amount?: number; status?: string } } };
}

export type WebhookOutcome = "ignored" | "unknown_order" | "already_settled" | "settled" | "refunded" | "amount_mismatch";

export async function handleRazorpayEvent(database: Database, gateway: PaymentGateway, event: RazorpayEvent): Promise<WebhookOutcome> {
  if (event.event !== "payment.captured" && event.event !== "order.paid") return "ignored";
  const p = event.payload?.payment?.entity;
  if (!p?.id || !p.order_id || p.status !== "captured") return "ignored";
  const paymentId = p.id;
  const rzpOrderId = p.order_id;

  // Same lock order as the browser route (order row, then payment row) so the two can't deadlock.
  const found = await database.reader().one("SELECT order_id FROM payments WHERE intent_id = ? AND provider = 'razorpay'", [rzpOrderId]);
  if (!found) return "unknown_order";
  return database.writer(async (db) => {
    await db.one("SELECT id FROM orders WHERE id = ? FOR UPDATE", [found.order_id]);
    const row = await db.one("SELECT id, order_id, status, amount_paise FROM payments WHERE intent_id = ? FOR UPDATE", [rzpOrderId]);
    if (!row) return "unknown_order";
    if (row.status === "succeeded" || row.status === "refunded") return "already_settled";
    if (Number(p.amount) !== Number(row.amount_paise)) {
      console.error(`razorpay webhook: amount ${p.amount} != expected ${row.amount_paise} for ${rzpOrderId}`);
      return "amount_mismatch";
    }
    const owed =
      row.status === "created" &&
      Boolean(await db.scalar("SELECT 1 FROM fulfilments WHERE order_id = ? AND status = 'pending_payment' LIMIT 1", [row.order_id]));
    if (owed) {
      await settlePayment(db, Number(row.order_id), rzpOrderId, true, null, paymentId);
      return "settled";
    }
    await gateway.refund(paymentId, Number(p.amount), { reason: "order_no_longer_payable", order_id: String(row.order_id) });
    await db.execute("UPDATE payments SET status = 'refunded', updated_at = ? WHERE id = ?", [utcnow(), row.id]);
    return "refunded";
  });
}
