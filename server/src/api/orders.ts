// Shopper orders: checkout, payment confirmation (Razorpay or the test gateway), history, cancel, return.

import { z } from "zod";
import { ACTIVE_CLAIM, CLAIM_STATUS_LABEL, type ClaimStatus, claimRef, warrantyUntil } from "../services/warranty.js";
import { type Db, type Row, utcnow } from "../db.js";
import { ApiError, type Ctx, RawResponse, api, forbidden, notFound, pageMeta, paginate, pathInt } from "../http.js";
import { mediaUrl } from "../services/catalog.js";
import { returnPickupOut } from "../services/shipping.js";
import { invoiceFileName, invoicePdf, loadInvoice } from "../services/invoice.js";
import {
  type Address,
  STATUS_LABEL,
  TRANSITIONS,
  cancelUnpaidOrder,
  createPaymentIntent,
  getSettings,
  placeOrder,
  refundFulfilment,
  restock,
  settlePayment,
  transition,
  withinReturnWindow,
} from "../services/commerce.js";
import { type PaymentGateway, paymentGateway } from "../services/payments.js";
import { LongText, Text, gstInShipment, optional } from "../util.js";
import { SELLER_LABEL_SQL } from "../services/seller-code.js";

/** Integer field (accepts numeric strings like pydantic's lax mode; missing → "Field required"). */
const IntField = () =>
  z.preprocess(
    (v) => (typeof v === "string" && /^\s*-?\d+\s*$/.test(v) ? Number(v) : v),
    z.number({ invalid_type_error: "Input should be a valid integer" }).int("Input should be a valid integer"),
  );

/** Pydantic's Literal wording for a bad value; other issues (e.g. missing field) keep the global message. */
const enumMessage =
  (choices: string): z.ZodErrorMap =>
  (issue, ctx) =>
    issue.code === z.ZodIssueCode.invalid_enum_value ? { message: `Input should be ${choices}` } : { message: ctx.defaultError };

const CheckoutIn = z.object({
  address_id: IntField().pipe(z.number().gt(0)),
  payment_method: z.enum(["cod", "online"], { errorMap: enumMessage("'cod' or 'online'") }),
  idempotency_key: z
    .string()
    .min(16)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, "String should match pattern '^[A-Za-z0-9_-]+$'"),
  vehicle_label: optional(Text(0, 120)),
});

const PaymentConfirmIn = z.object({
  intent_id: z.string().min(8).max(80),
  outcome: z.enum(["success", "failure"], { errorMap: enumMessage("'success' or 'failure'") }),
});

const ReasonIn = z.object({
  reason: LongText(3, 500),
});

/** A UPI ID: name@bank (letters, digits, dot, hyphen, underscore). */
export const UPI_ID = /^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9]{1,31}$/;

const ReturnIn = ReasonIn.extend({
  // Cash on delivery only: where Partzit sends the refund.
  refund_upi: z.string().trim().max(100).optional(),
});

/** Shopper order filters: an order matches a status group when any of its shipments is in it. */
const ORDER_GROUPS = {
  awaiting_payment: ["pending_payment"],
  active: ["placed", "packed", "shipped"],
  delivered: ["delivered"],
  returns: ["return_requested", "returned"],
  cancelled: ["cancelled"],
} as const;
type OrderGroup = keyof typeof ORDER_GROUPS;
const ORDER_PERIOD_DAYS = { "30d": 30, "6m": 183, "1y": 365 } as const;

/** "" or a missing value means "no filter". */
const blankToNull = (v: unknown) => (v === "" || v === undefined ? null : v);

const OrdersQuery = z.object({
  status: z.preprocess(blankToNull, z.enum(["awaiting_payment", "active", "delivered", "returns", "cancelled"]).nullable()),
  period: z.preprocess(blankToNull, z.enum(["30d", "6m", "1y"]).nullable()),
  q: z.string().max(2000).default("").transform((s) => s.trim().slice(0, 60)), // longer text is cut, not refused
  page: IntField().pipe(z.number().gte(1).lte(1000)).default(1),
  per_page: IntField().pipe(z.number().gte(1).lte(50)).default(10),
});

const groupClause = (group: OrderGroup) =>
  `EXISTS (SELECT 1 FROM fulfilments f WHERE f.order_id = o.id AND f.status IN (${ORDER_GROUPS[group].map((s) => `'${s}'`).join(",")}))`;

export async function fulfilmentOut(
  db: Db,
  f: Row,
  { returnDays, perspective }: { returnDays: number; perspective: string },
): Promise<Record<string, unknown>> {
  const items = await db.all(
    `SELECT oi.id, oi.product_id, oi.title, oi.brand, oi.part_number, oi.sku, oi.unit_price_paise,
            oi.quantity, oi.line_total_paise, oi.gst_rate_bps, oi.hsn_code, oi.list_price_paise, oi.warranty_months,
            (SELECT c.id FROM warranty_claims c WHERE c.order_item_id = oi.id ORDER BY c.id DESC LIMIT 1) AS claim_id,
            (SELECT c.status FROM warranty_claims c WHERE c.order_item_id = oi.id ORDER BY c.id DESC LIMIT 1) AS claim_status,
            (SELECT m.thumb_path FROM media m WHERE m.product_id = oi.product_id ORDER BY m.position, m.id LIMIT 1) AS thumb
     FROM order_items oi WHERE oi.fulfilment_id = ? ORDER BY oi.id`,
    [f.id],
  );
  const events = await db.all(
    "SELECT status, note, created_at FROM fulfilment_events WHERE fulfilment_id = ? ORDER BY id",
    [f.id],
  );
  const out: Record<string, unknown> = {
    id: f.id,
    status: f.status,
    status_label: STATUS_LABEL[f.status],
    seller: { id: f.seller_id, name: f.seller_name ?? null },
    items_paise: f.items_paise,
    shipping_paise: f.shipping_paise,
    // What this shipment cost the buyer (parts plus its delivery charge).
    subtotal_paise: Number(f.items_paise) + Number(f.shipping_paise),
    item_count: items.reduce((n, i) => n + Number(i.quantity), 0),
    carrier: f.carrier,
    tracking_number: f.tracking_number,
    cancel_reason: f.cancel_reason,
    return_reason: f.return_reason,
    refund_paise: f.refund_paise,
    // Cash on delivery return: amount owed to the buyer, where it goes and when it was sent.
    refund_due_paise: Number(f.refund_due_paise ?? 0),
    refund_upi: f.refund_upi ?? null,
    refund_reference: f.refund_reference ?? null,
    refund_paid_at: f.refund_paid_at ?? null,
    return_pickup: returnPickupOut(f),
    shipped_at: f.shipped_at,
    delivered_at: f.delivered_at,
    invoice_number: f.invoice_number ?? null,
    items: items.map(({ thumb, list_price_paise, claim_id, claim_status, warranty_months, ...rest }) => {
      const until = warrantyUntil(f.delivered_at, Number(warranty_months ?? 0));
      const active = claim_status !== null && claim_status !== undefined && ACTIVE_CLAIM.includes(claim_status);
      return {
      ...rest,
      warranty_months: Number(warranty_months ?? 0),
      // Last day of the warranty (null before delivery or without warranty) and the latest claim.
      warranty_until: until ? until.toISOString() : null,
      warranty_claim: claim_id ? { id: claim_id, ref: claimRef(claim_id), status: claim_status, label: CLAIM_STATUS_LABEL[claim_status as ClaimStatus] ?? claim_status } : null,
      can_claim_warranty: perspective === "buyer" && f.status === "delivered" && until !== null && until.getTime() >= Date.now() && !active,
      // The price before the mechanic trade discount; null when the line had no discount.
      list_price_paise: list_price_paise === null || list_price_paise === undefined ? null : Number(list_price_paise),
      image: mediaUrl(thumb),
    };
    }),
    events: events.map((e) => ({ ...e, label: STATUS_LABEL[e.status] ?? e.status })),
  };
  if (perspective === "buyer") {
    out.can_cancel = TRANSITIONS.cancel_buyer[0].has(f.status) || TRANSITIONS.cancel_unpaid[0].has(f.status);
    out.can_return = f.status === "delivered" && withinReturnWindow(f, returnDays);
  }
  return out;
}

export async function orderOut(db: Db, order: Row, { returnDays }: { returnDays: number }) {
  const fulfilments = await db.all(
    `SELECT f.*, ${SELLER_LABEL_SQL} AS seller_name FROM fulfilments f JOIN sellers s ON s.id = f.seller_id
     WHERE f.order_id = ? ORDER BY f.id`,
    [order.id],
  );
  const payment = await db.one(
    "SELECT intent_id, status, provider FROM payments WHERE order_id = ? ORDER BY id DESC LIMIT 1",
    [order.id],
  );
  // Present while an online payment is still owed (pending, or failed and retryable).
  const paymentOwed =
    payment !== null &&
    order.payment_method === "online" &&
    (order.payment_status === "pending" || order.payment_status === "failed") &&
    fulfilments.some((f) => f.status === "pending_payment");
  const fulfilmentsOut = [];
  for (const f of fulfilments) fulfilmentsOut.push(await fulfilmentOut(db, f, { returnDays, perspective: "buyer" }));
  // Which lines of this order the buyer has reviewed (one review per order line, so buying the same
  // part again can be reviewed again): the order page shows "Write a review" or "You reviewed this".
  const itemIds = fulfilmentsOut.flatMap((f) => (f.items as { id: number }[]).map((i) => i.id));
  const reviewed = new Set<number>(
    itemIds.length
      ? (await db.all("SELECT order_item_id FROM reviews WHERE order_item_id = ANY(?::bigint[])", [itemIds])).map((r) => Number(r.order_item_id))
      : [],
  );
  for (const f of fulfilmentsOut) {
    for (const item of f.items as { id: number; reviewed?: boolean }[]) item.reviewed = reviewed.has(item.id);
  }
  const refundedPaise = fulfilments.reduce((sum, f) => sum + Number(f.refund_paise ?? 0), 0);
  return {
    id: order.id,
    number: order.number,
    created_at: order.created_at,
    payment_method: order.payment_method,
    payment_status: order.payment_status,
    items_paise: order.items_paise,
    shipping_paise: order.shipping_paise,
    total_paise: order.total_paise,
    // Money given back (cancelled or returned shipments) and what the buyer paid after that.
    refunded_paise: refundedPaise,
    net_paid_paise: Number(order.total_paise) - refundedPaise,
    item_count: fulfilmentsOut.reduce((n, f) => n + Number(f.item_count), 0),
    shipment_count: fulfilmentsOut.length,
    // Set on a mechanic's order: their tier and what the trade discount took off.
    mechanic_tier: order.mechanic_tier ?? null,
    mechanic_discount_paise: Number(order.mechanic_discount_paise ?? 0),
    // Worked out from the order lines rather than read from orders.gst_paise, so orders placed before
    // delivery charges were counted show the same GST as their invoices.
    gst_paise: fulfilmentsOut.reduce(
      (sum, f) =>
        sum +
        gstInShipment(
          (f.items as { line_total_paise: number; gst_rate_bps: number }[]).map((i) => ({ totalPaise: Number(i.line_total_paise), rateBps: Number(i.gst_rate_bps) })),
          Number(f.shipping_paise),
        ),
      0,
    ),
    vehicle_label: order.vehicle_label,
    address: {
      full_name: order.ship_name,
      phone: order.ship_phone,
      line1: order.ship_line1,
      line2: order.ship_line2,
      landmark: order.ship_landmark,
      city: order.ship_city,
      state: order.ship_state,
      pincode: order.ship_pincode,
    },
    payment: paymentOwed && payment
      ? {
          intent_id: payment.intent_id,
          status: payment.status,
          provider: payment.provider,
          // What Razorpay Checkout needs in the browser (the key id is public by design).
          ...(payment.provider === "razorpay" ? { key_id: paymentGateway()?.keyId ?? null } : {}),
        }
      : null,
    fulfilments: fulfilmentsOut,
  };
}

/**
 * The shipment's GST invoice as a PDF download; 404 until it has shipped. The buyer's copy names the
 * seller by shop name only (no address, GSTIN or phone), so buyers order through Partzit rather than
 * contacting the seller directly; the seller's and admin's copies carry the full details.
 */
export async function invoiceResponse(ctx: Ctx, f: Row, { buyerCopy = false } = {}): Promise<RawResponse> {
  const invoice = await loadInvoice(ctx.db, f, ctx.settings.appName);
  if (!invoice) throw notFound("Invoice");
  return new RawResponse(await invoicePdf(invoice, { sellerDetails: !buyerCopy }), "application/pdf", {
    "content-disposition": `attachment; filename="${invoiceFileName(invoice.number)}"`,
    "cache-control": "private, no-store",
  });
}

async function returnDays(ctx: Ctx): Promise<number> {
  return (await getSettings(ctx.db, ctx.settings)).return_window_days;
}

/**
 * Load the caller's own order. 404 rather than 403: don't reveal other people's order IDs.
 * Write endpoints lock the row so concurrent confirm/retry/cancel calls on one order serialise
 * (SQLite's single writer did this implicitly).
 */
async function ownOrder(ctx: Ctx, orderId: number, { lock = false }: { lock?: boolean } = {}): Promise<Row> {
  const user = ctx.requireUser();
  const order = await ctx.db.one(`SELECT * FROM orders WHERE id = ?${lock ? " FOR UPDATE" : ""}`, [orderId]);
  if (!order || order.buyer_id !== user.id) throw notFound("Order");
  return order;
}

async function freshOrder(ctx: Ctx, orderId: number): Promise<Row> {
  const fresh = await ctx.db.one("SELECT * FROM orders WHERE id = ?", [orderId]);
  if (!fresh) throw new Error(`order ${orderId} missing`);
  return fresh;
}

api.route("POST", "/api/orders", { auth: "buyer", body: CheckoutIn, rate: "checkout", status: 201 }, async (ctx) => {
  const user = ctx.requireUser();
  const body = ctx.body;
  if (body.payment_method === "cod" && !ctx.settings.codEnabled) {
    throw new ApiError(422, "cod_unavailable", "Cash on delivery is no longer available. Please pay online.", {
      fields: { payment_method: "Pay online." },
    });
  }
  const address = await ctx.db.one("SELECT * FROM addresses WHERE id = ? AND user_id = ?", [body.address_id, user.id]);
  if (!address) {
    throw new ApiError(422, "validation_error", "Choose a delivery address.", {
      fields: { address_id: "Choose an address." },
    });
  }
  const orderId = await placeOrder(ctx.db, ctx.settings, {
    buyerId: user.id,
    address: address as unknown as Address,
    paymentMethod: body.payment_method,
    idempotencyKey: body.idempotency_key,
    vehicleLabel: body.vehicle_label || null,
  });
  const order = await freshOrder(ctx, orderId);
  await ctx.audit("order.placed", "order", orderId, { total_paise: order.total_paise, method: body.payment_method });
  return orderOut(ctx.db, order, { returnDays: await returnDays(ctx) });
});

api.route("GET", "/api/orders", { auth: "user", query: OrdersQuery }, async (ctx) => {
  const user = ctx.requireUser();
  const q = ctx.query;
  const { limit, offset } = paginate(q.page, q.per_page);

  // Search and period narrow everything, tab counts included; the status tab is applied on top.
  const base = ["o.buyer_id = ?"];
  const baseParams: unknown[] = [user.id];
  if (q.period) {
    base.push("o.created_at >= ?");
    baseParams.push(new Date(Date.now() - ORDER_PERIOD_DAYS[q.period] * 86_400_000).toISOString());
  }
  const text = q.q.trim();
  if (text) {
    // Order number, or the title / brand / part number of anything in the order.
    const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    base.push(
      "(o.number ILIKE ? OR EXISTS (SELECT 1 FROM order_items oi JOIN fulfilments f ON f.id = oi.fulfilment_id WHERE f.order_id = o.id" +
        " AND (oi.title ILIKE ? OR oi.brand ILIKE ? OR oi.part_number ILIKE ?)))",
    );
    baseParams.push(like, like, like, like);
  }
  const where = q.status ? [...base, groupClause(q.status)] : base;
  const sqlWhere = ` FROM orders o WHERE ${where.join(" AND ")}`;
  const countCols = (Object.keys(ORDER_GROUPS) as OrderGroup[]).map((g) => `COUNT(*) FILTER (WHERE ${groupClause(g)}) AS ${g}`);

  const [total, rows, counts, days] = await Promise.all([
    ctx.db.scalar(`SELECT COUNT(*)${sqlWhere}`, baseParams),
    ctx.db.all(`SELECT o.*${sqlWhere} ORDER BY o.id DESC LIMIT ? OFFSET ?`, [...baseParams, limit, offset]),
    ctx.db.one(`SELECT COUNT(*) AS "all", ${countCols.join(", ")} FROM orders o WHERE ${base.join(" AND ")}`, baseParams),
    returnDays(ctx),
  ]);
  // Five orders at a time: each orderOut runs several queries, and reads share a pool of 20 connections.
  const items: Awaited<ReturnType<typeof orderOut>>[] = [];
  for (let i = 0; i < rows.length; i += 5) {
    items.push(...(await Promise.all(rows.slice(i, i + 5).map((r) => orderOut(ctx.db, r, { returnDays: days })))));
  }
  const countsOut: Record<string, number> = {};
  for (const [k, v] of Object.entries(counts ?? {})) countsOut[k] = Number(v);
  return { items, counts: countsOut, ...pageMeta(Number(total ?? 0), q.page, limit) };
});

api.route("GET", "/api/orders/{order_id:int}", { auth: "user" }, async (ctx) => {
  const order = await ownOrder(ctx, pathInt(ctx, "order_id"));
  return orderOut(ctx.db, order, { returnDays: await returnDays(ctx) });
});

/** Test-mode gateway callback. Disabled in production, where only signed provider webhooks settle payments. */
api.route(
  "POST",
  "/api/orders/{order_id:int}/payment/confirm",
  { auth: "user", body: PaymentConfirmIn, rate: "checkout" },
  async (ctx) => {
    if (!ctx.settings.paymentsTestMode) throw forbidden("Test payments are disabled.");
    const order = await ownOrder(ctx, pathInt(ctx, "order_id"), { lock: true });
    const succeeded = ctx.body.outcome === "success";
    await settlePayment(ctx.db, order.id, ctx.body.intent_id, succeeded, ctx.requireUser().id);
    await ctx.audit(`payment.${succeeded ? "succeeded" : "failed"}`, "order", order.id);
    return orderOut(ctx.db, await freshOrder(ctx, order.id), { returnDays: await returnDays(ctx) });
  },
);

const RazorpayConfirmIn = z.object({
  razorpay_order_id: z.string().min(6).max(64),
  razorpay_payment_id: z.string().min(6).max(64),
  razorpay_signature: z.string().min(16).max(256),
});

/**
 * Razorpay Checkout finished in the browser. Trust nothing it says until the signature checks out,
 * then ask Razorpay for the payment itself (capturing it if it's only authorised) and mark the order
 * paid. Safe to call twice; the webhook may also have settled it already.
 */
api.route(
  "POST",
  "/api/orders/{order_id:int}/payment/razorpay",
  { auth: "user", body: RazorpayConfirmIn, rate: "checkout" },
  async (ctx) => {
    const gateway = paymentGateway();
    if (!gateway) throw new ApiError(503, "payments_unavailable", "Online payment isn't set up right now.");
    const order = await ownOrder(ctx, pathInt(ctx, "order_id"), { lock: true });
    const b = ctx.body;
    const payment = await ctx.db.one(
      "SELECT id, status, amount_paise FROM payments WHERE order_id = ? AND intent_id = ? AND provider = 'razorpay' FOR UPDATE",
      [order.id, b.razorpay_order_id],
    );
    if (!payment) throw new ApiError(400, "unknown_payment", "This payment doesn't belong to this order.");
    if (!gateway.checkoutSignatureValid(b.razorpay_order_id, b.razorpay_payment_id, b.razorpay_signature)) {
      throw new ApiError(400, "bad_signature", "We couldn't verify this payment. If money was taken, it will be refunded automatically.");
    }
    if (payment.status === "succeeded") {
      return orderOut(ctx.db, await freshOrder(ctx, order.id), { returnDays: await returnDays(ctx) });
    }
    const owed =
      payment.status === "created" &&
      Boolean(await ctx.db.scalar("SELECT 1 FROM fulfilments WHERE order_id = ? AND status = 'pending_payment' LIMIT 1", [order.id]));
    if (!owed) {
      // Paid too late (the order was cancelled for non-payment, or a newer payment request replaced
      // this one): give the money back. An uncaptured authorisation is released by Razorpay itself.
      const p = await gateway.fetchPayment(b.razorpay_payment_id);
      if (p.status === "captured" && p.order_id === b.razorpay_order_id && payment.status !== "refunded") {
        await gateway.refund(p.id, Number(p.amount), { reason: "order_no_longer_payable", order_id: String(order.id) });
        await ctx.db.execute("UPDATE payments SET status = 'refunded', updated_at = ? WHERE id = ?", [utcnow(), payment.id]);
      }
      throw new ApiError(409, "order_not_payable", "This order was cancelled before the payment finished, so the money is being refunded.", { commit: true });
    }
    await capturedPayment(gateway, b.razorpay_payment_id, b.razorpay_order_id, Number(payment.amount_paise));
    await settlePayment(ctx.db, order.id, b.razorpay_order_id, true, ctx.requireUser().id, b.razorpay_payment_id);
    await ctx.audit("payment.succeeded", "order", order.id, { provider: "razorpay", payment: b.razorpay_payment_id });
    return orderOut(ctx.db, await freshOrder(ctx, order.id), { returnDays: await returnDays(ctx) });
  },
);

/**
 * Make sure a Razorpay payment really is for this Razorpay order and amount, and is captured
 * (capturing it if it's only authorised). Throws if it failed or doesn't match.
 */
export async function capturedPayment(gateway: PaymentGateway, paymentId: string, rzpOrderId: string, amountPaise: number): Promise<void> {
  let p = await gateway.fetchPayment(paymentId);
  if (p.order_id !== rzpOrderId || Number(p.amount) !== amountPaise) {
    throw new ApiError(400, "payment_mismatch", "This payment doesn't match the order. Please contact support.");
  }
  if (p.status === "authorized") p = await gateway.capture(paymentId, amountPaise);
  if (p.status !== "captured") {
    throw new ApiError(402, "payment_failed", "The payment didn't go through. You can try again.");
  }
}

api.route("POST", "/api/orders/{order_id:int}/payment/retry", { auth: "user", rate: "checkout" }, async (ctx) => {
  const order = await ownOrder(ctx, pathInt(ctx, "order_id"), { lock: true });
  if (order.payment_method !== "online" || (order.payment_status !== "pending" && order.payment_status !== "failed")) {
    throw new ApiError(409, "invalid_state", "This order doesn't need payment.");
  }
  if (!(await ctx.db.scalar("SELECT 1 FROM fulfilments WHERE order_id = ? AND status = 'pending_payment'", [order.id]))) {
    throw new ApiError(409, "invalid_state", "This order doesn't need payment.");
  }
  await ctx.db.execute("UPDATE payments SET status = 'failed', updated_at = ? WHERE order_id = ? AND status = 'created'", [
    utcnow(),
    order.id,
  ]);
  await createPaymentIntent(ctx.db, order.id, order.total_paise);
  await ctx.db.execute("UPDATE orders SET payment_status = 'pending', updated_at = ? WHERE id = ?", [utcnow(), order.id]);
  return orderOut(ctx.db, await freshOrder(ctx, order.id), { returnDays: await returnDays(ctx) });
});

api.route("GET", "/api/orders/{order_id:int}/fulfilments/{fulfilment_id:int}/invoice.pdf", { auth: "user" }, async (ctx) => {
  const order = await ownOrder(ctx, pathInt(ctx, "order_id"));
  const f = await ctx.db.one("SELECT * FROM fulfilments WHERE id = ? AND order_id = ?", [pathInt(ctx, "fulfilment_id"), order.id]);
  if (!f) throw notFound("Shipment");
  return invoiceResponse(ctx, f, { buyerCopy: true });
});

async function ownFulfilment(ctx: Ctx): Promise<[Row, Row]> {
  const order = await ownOrder(ctx, pathInt(ctx, "order_id"), { lock: true });
  const f = await ctx.db.one("SELECT * FROM fulfilments WHERE id = ? AND order_id = ?", [
    pathInt(ctx, "fulfilment_id"),
    order.id,
  ]);
  if (!f) throw notFound("Shipment");
  return [order, f];
}

api.route(
  "POST",
  "/api/orders/{order_id:int}/fulfilments/{fulfilment_id:int}/cancel",
  { auth: "user", body: ReasonIn, rate: "write" },
  async (ctx) => {
    const [order, f] = await ownFulfilment(ctx);
    const user = ctx.requireUser();
    if (f.status === "pending_payment") {
      await cancelUnpaidOrder(ctx.db, order.id, "buyer", user.id, ctx.body.reason);
    } else {
      await transition(ctx.db, f, "cancel_buyer", "buyer", user.id, ctx.body.reason, { cancel_reason: ctx.body.reason });
      await restock(ctx.db, f.id);
      await refundFulfilment(ctx.db, f);
    }
    await ctx.audit("fulfilment.cancelled_by_buyer", "fulfilment", f.id, { order: order.number });
    return orderOut(ctx.db, await freshOrder(ctx, order.id), { returnDays: await returnDays(ctx) });
  },
);

api.route(
  "POST",
  "/api/orders/{order_id:int}/fulfilments/{fulfilment_id:int}/return",
  { auth: "user", body: ReturnIn, rate: "write" },
  async (ctx) => {
    const [order, f] = await ownFulfilment(ctx);
    const days = await returnDays(ctx);
    const upi = ctx.body.refund_upi?.trim() || null;
    if (order.payment_method === "cod" && (!upi || !UPI_ID.test(upi))) {
      throw new ApiError(422, "validation_error", "Enter the UPI ID for your refund.", {
        fields: { refund_upi: upi ? "That doesn't look like a UPI ID (for example name@okaxis)." : "You paid cash, so the refund is sent by UPI." },
      });
    }
    if (f.status === "delivered" && !withinReturnWindow(f, days)) {
      throw new ApiError(409, "return_window_closed", `Returns are accepted within ${days} ${days === 1 ? "day" : "days"} of delivery.`);
    }
    await transition(ctx.db, f, "request_return", "buyer", ctx.requireUser().id, ctx.body.reason, {
      return_reason: ctx.body.reason,
      ...(order.payment_method === "cod" ? { refund_upi: upi } : {}),
    });
    await ctx.audit("fulfilment.return_requested", "fulfilment", f.id, { order: order.number });
    return orderOut(ctx.db, await freshOrder(ctx, order.id), { returnDays: days });
  },
);
