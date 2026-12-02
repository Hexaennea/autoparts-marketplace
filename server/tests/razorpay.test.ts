// Razorpay online payments, against a fake Razorpay (no network, no real keys): order creation,
// the signed browser callback, the webhook backup, refunds on cancel, and late payments.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { afterEach, test } from "node:test";
import request from "supertest";
import type { PaymentGateway, RazorpayOrder, RazorpayPayment, RazorpayRefund } from "../src/services/payments.js";
import { setPaymentGatewayForTests } from "../src/services/payments.js";
import { BUYER, SELLER_A, type TestEnv, checkout, productFor, setup } from "./helpers.js";

const sign = (secret: string, data: string | Buffer) => createHmac("sha256", secret).update(data).digest("hex");

class FakeRazorpay implements PaymentGateway {
  readonly name = "razorpay" as const;
  readonly keyId = "rzp_test_FAKEKEY123";
  readonly keySecret = "fake-key-secret";
  readonly webhookSecret = "fake-webhook-secret";
  orders = new Map<string, RazorpayOrder>();
  payments = new Map<string, RazorpayPayment>();
  refunds: { payment: string; amount: number }[] = [];
  private n = 0;

  checkoutSignatureValid(orderId: string, paymentId: string, signature: string) {
    return signature === sign(this.keySecret, `${orderId}|${paymentId}`);
  }
  webhookSignatureValid(raw: Buffer, signature: string) {
    return signature === sign(this.webhookSecret, raw);
  }
  async createOrder(amount: number): Promise<RazorpayOrder> {
    const o = { id: `order_FAKE${Date.now().toString(36)}${++this.n}`, amount, status: "created" };
    this.orders.set(o.id, o);
    return o;
  }
  /** The buyer pays in the Razorpay window. */
  pay(orderId: string, status: "authorized" | "captured" = "authorized"): string {
    const id = `pay_FAKE${++this.n}`;
    this.payments.set(id, { id, order_id: orderId, amount: this.orders.get(orderId)!.amount, status });
    return id;
  }
  async fetchPayment(id: string): Promise<RazorpayPayment> {
    const p = this.payments.get(id);
    if (!p) throw new Error("no such payment");
    return { ...p };
  }
  async capture(id: string): Promise<RazorpayPayment> {
    const p = this.payments.get(id)!;
    p.status = "captured";
    return { ...p };
  }
  async refund(payment: string, amount: number): Promise<RazorpayRefund> {
    this.refunds.push({ payment, amount });
    return { id: `rfnd_FAKE${++this.n}`, amount, status: "processed" };
  }
  callback(orderId: string, paymentId: string) {
    return { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sign(this.keySecret, `${orderId}|${paymentId}`) };
  }
}

async function withEnv(fn: (env: TestEnv, rzp: FakeRazorpay) => Promise<void>) {
  const rzp = new FakeRazorpay();
  setPaymentGatewayForTests(rzp);
  const env = await setup();
  try {
    await fn(env, rzp);
  } finally {
    await env.close();
  }
}
afterEach(() => setPaymentGatewayForTests(undefined));

let keyN = 0;
async function onlineOrder(env: TestEnv) {
  const buyer = await env.client(BUYER);
  const product = await productFor(env.db, SELLER_A[0]);
  await buyer.put(`/api/cart/items/${product.id}`, { quantity: 1 });
  const res = await checkout(buyer, "online", `rzp-key-${Date.now()}-${++keyN}-abcdefgh`);
  assert.equal(res.status, 201, res.text);
  return { buyer, order: res.body.data };
}

function webhook(env: TestEnv, rzp: FakeRazorpay, event: object, signature?: string) {
  const raw = JSON.stringify(event);
  return request(env.app.express)
    .post("/api/webhooks/razorpay")
    .set("Host", "testserver")
    .set("content-type", "application/json")
    .set("x-razorpay-signature", signature ?? sign(rzp.webhookSecret, raw))
    .send(raw);
}
const captured = (p: RazorpayPayment) => ({ event: "payment.captured", payload: { payment: { entity: { ...p, status: "captured" } } } });

test("razorpay: an online order gets a Razorpay order; the signed callback captures and marks it paid", () =>
  withEnv(async (env, rzp) => {
    const { buyer, order } = await onlineOrder(env);
    assert.equal(order.payment.provider, "razorpay");
    assert.equal(order.payment.key_id, rzp.keyId);
    assert.ok(rzp.orders.get(order.payment.intent_id), "Razorpay order created");
    assert.equal(rzp.orders.get(order.payment.intent_id)!.amount, order.total_paise, "for the exact amount");

    const paymentId = rzp.pay(order.payment.intent_id, "authorized");
    const forged = await buyer.post(`/api/orders/${order.id}/payment/razorpay`, { ...rzp.callback(order.payment.intent_id, paymentId), razorpay_signature: "0".repeat(64) });
    assert.equal(forged.status, 400, "a forged signature is refused");

    const ok = await buyer.post(`/api/orders/${order.id}/payment/razorpay`, rzp.callback(order.payment.intent_id, paymentId));
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.body.data.payment_status, "paid");
    assert.equal(rzp.payments.get(paymentId)!.status, "captured", "an authorised payment is captured");
    assert.equal(await env.db.scalar("SELECT payment_ref FROM orders WHERE id = ?", [order.id]), paymentId, "payment id kept for refunds");
    assert.equal(ok.body.data.fulfilments[0].status, "placed");

    const again = await buyer.post(`/api/orders/${order.id}/payment/razorpay`, rzp.callback(order.payment.intent_id, paymentId));
    assert.equal(again.status, 200, "calling twice is harmless");
  }));

test("razorpay: the webhook marks the order paid if the buyer never came back; bad signatures and replays are safe", () =>
  withEnv(async (env, rzp) => {
    const { order } = await onlineOrder(env);
    const paymentId = rzp.pay(order.payment.intent_id, "captured");
    const event = captured(rzp.payments.get(paymentId)!);

    assert.equal((await webhook(env, rzp, event, "f".repeat(64))).status, 400, "unsigned webhook refused");
    assert.equal(await env.db.scalar("SELECT payment_status FROM orders WHERE id = ?", [order.id]), "pending");

    const res = await webhook(env, rzp, event);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.outcome, "settled");
    assert.equal(await env.db.scalar("SELECT payment_status FROM orders WHERE id = ?", [order.id]), "paid");
    assert.equal((await webhook(env, rzp, event)).body.outcome, "already_settled", "a replay changes nothing");
    assert.equal(rzp.refunds.length, 0);
  }));

test("razorpay: cancelling a paid shipment refunds it through Razorpay", () =>
  withEnv(async (env, rzp) => {
    const { buyer, order } = await onlineOrder(env);
    const paymentId = rzp.pay(order.payment.intent_id, "captured");
    assert.equal((await buyer.post(`/api/orders/${order.id}/payment/razorpay`, rzp.callback(order.payment.intent_id, paymentId))).status, 200);

    const seller = await env.client(SELLER_A);
    const f = order.fulfilments[0];
    const res = await seller.post(`/api/seller/orders/${f.id}/cancel`, { reason: "Out of stock" });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(rzp.refunds, [{ payment: paymentId, amount: f.items_paise + f.shipping_paise }]);
    assert.equal(await env.db.scalar("SELECT payment_status FROM orders WHERE id = ?", [order.id]), "refunded");
    assert.ok(await env.db.scalar("SELECT 1 FROM fulfilment_events WHERE fulfilment_id = ? AND note LIKE 'Refund of %Razorpay%'", [f.id]));
  }));

test("razorpay: money paid after the order was cancelled is refunded straight away", () =>
  withEnv(async (env, rzp) => {
    const { buyer, order } = await onlineOrder(env);
    const f = order.fulfilments[0];
    assert.equal((await buyer.post(`/api/orders/${order.id}/fulfilments/${f.id}/cancel`, { reason: "Changed my mind" })).status, 200);

    // The webhook arrives for a payment completed in a still-open Razorpay window.
    const late = rzp.pay(order.payment.intent_id, "captured");
    const res = await webhook(env, rzp, captured(rzp.payments.get(late)!));
    assert.equal(res.body.outcome, "refunded");
    assert.deepEqual(rzp.refunds, [{ payment: late, amount: order.total_paise }]);

    // The browser callback for the same late payment doesn't refund twice.
    const cb = await buyer.post(`/api/orders/${order.id}/payment/razorpay`, rzp.callback(order.payment.intent_id, late));
    assert.equal(cb.status, 409);
    assert.equal(rzp.refunds.length, 1);
  }));

test("razorpay: off when no gateway is configured (test gateway is used)", async () => {
  setPaymentGatewayForTests(null);
  const env = await setup();
  try {
    const { order } = await onlineOrder(env);
    assert.equal(order.payment.provider, "testpay");
    const res = await request(env.app.express).post("/api/webhooks/razorpay").set("Host", "testserver").send("{}");
    assert.equal(res.status, 400);
  } finally {
    await env.close();
  }
});
