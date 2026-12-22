// Notifications: orders (buyers and sellers), listings and seller accounts (admins and sellers).
//
// notify() writes the in-app notification (the bell list) and queues one push per registered phone
// (push_outbox). It runs inside the caller's transaction, so a notification exists exactly when the
// order change that caused it was committed. Pushing happens later, in the outbox worker (push.ts),
// so a slow or failing push service can never fail or slow down an order.
//
// Messages are written here, in one place, so wording stays consistent across web and app.

import type { Db, Row } from "../db.js";
import { SELLER_LABEL_SQL } from "./seller-code.js";

export interface Notice {
  kind: string;
  title: string;
  body: string;
  link: string | null;
}

let outboxDirty = false;
let kicker: (() => void) | null = null;

/** jobs.ts registers the push worker's "run now" here (nothing is registered in tests). */
export function setOutboxKicker(fn: (() => void) | null): void {
  kicker = fn;
}

/**
 * Called by http.ts after a write request commits: if it queued pushes, wake the worker now
 * instead of waiting for its next 15-second pass. (Before commit the worker could not see them.)
 */
export function kickOutboxIfDirty(): void {
  if (!outboxDirty) return;
  outboxDirty = false;
  kicker?.();
}

/** Store a notification for one user and queue it for each of their phones. */
export async function notify(db: Db, userId: number, n: Notice): Promise<number> {
  const id = await db.insert("INSERT INTO notifications (user_id, kind, title, body, link) VALUES (?, ?, ?, ?, ?)", [
    userId,
    n.kind,
    n.title.slice(0, 120),
    n.body.slice(0, 500),
    n.link,
  ]);
  const queued = await db.execute(
    "INSERT INTO push_outbox (notification_id, device_id) SELECT ?, id FROM push_devices WHERE user_id = ?",
    [id, userId],
  );
  if (queued) outboxDirty = true;
  return id;
}

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const rupees = (paise: number) => `₹${inr.format(Number(paise) / 100)}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Order, seller and buyer details needed to word a message about one shipment. */
async function shipmentContext(db: Db, fulfilmentId: number) {
  return db.one(
    `SELECT f.id, f.order_id, f.items_paise, f.shipping_paise, f.carrier, f.tracking_number,
            o.number, o.buyer_id, o.payment_method,
            s.user_id AS seller_user_id, ${SELLER_LABEL_SQL} AS seller_name,
            (SELECT COALESCE(SUM(quantity), 0) FROM order_items WHERE fulfilment_id = f.id) AS units
     FROM fulfilments f JOIN orders o ON o.id = f.order_id JOIN sellers s ON s.id = f.seller_id
     WHERE f.id = ?`,
    [fulfilmentId],
  );
}

/**
 * A new order is live (COD at checkout, or online once paid): confirm to the buyer once, and tell
 * each seller about their part. Shipments still awaiting payment are skipped.
 */
export async function orderPlacedNotices(db: Db, orderId: number): Promise<void> {
  const order = await db.one("SELECT id, number, buyer_id, total_paise, payment_method FROM orders WHERE id = ?", [orderId]);
  if (!order) return;
  const shipments = await db.all("SELECT id FROM fulfilments WHERE order_id = ? AND status = 'placed' ORDER BY id", [orderId]);
  if (!shipments.length) return;
  const payment = order.payment_method === "cod" ? "Cash on delivery" : "Paid online";
  await notify(db, order.buyer_id, {
    kind: "order_placed",
    title: "Order confirmed",
    body: `Order ${order.number} is confirmed. Total ${rupees(order.total_paise)} · ${payment}. We'll tell you when it ships.`,
    link: `/orders/${order.id}`,
  });
  for (const s of shipments) {
    const c = await shipmentContext(db, s.id);
    if (!c) continue;
    await notify(db, c.seller_user_id, {
      kind: "seller_new_order",
      title: `New order ${c.number}`,
      body: `${plural(Number(c.units), "item")} · ${rupees(c.items_paise + c.shipping_paise)} · ${c.payment_method === "cod" ? "COD" : "Prepaid"}. Pack within a day and ship within two.`,
      link: `/seller/orders/${c.id}`,
    });
  }
}

/** The buyer's online payment never arrived, so the whole order was cancelled by the system. */
export async function unpaidCancelledNotice(db: Db, orderId: number): Promise<void> {
  const order = await db.one("SELECT id, number, buyer_id FROM orders WHERE id = ?", [orderId]);
  if (!order) return;
  await notify(db, order.buyer_id, {
    kind: "order_cancelled",
    title: "Order cancelled",
    body: `Payment for order ${order.number} wasn't completed in time, so it was cancelled. Nothing was charged.`,
    link: `/orders/${order.id}`,
  });
}

/**
 * A shipment changed state (see TRANSITIONS in commerce.ts). Called after the row was updated, so
 * carrier and tracking number are current. `note` is the reason given, if any. Actions with no
 * message (pack, pay, cancel_unpaid) are ignored. `actor` says who did it: when PartPilot's admin
 * cancels or settles a return, the buyer is told it was PartPilot and the seller is told too.
 */
export async function shipmentNotice(db: Db, fulfilment: Row, action: string, note: string | null, actor: string = "seller"): Promise<void> {
  if (!["ship", "deliver", "cancel_buyer", "cancel_seller", "request_return", "accept_return", "reject_return"].includes(action)) {
    return;
  }
  const c = await shipmentContext(db, fulfilment.id);
  if (!c) return;
  const buyerLink = `/orders/${c.order_id}`;
  const sellerLink = `/seller/orders/${c.id}`;
  // " Reason: Part was used." — always ends a sentence, since more text may follow it.
  const said = note?.trim() ?? "";
  const reason = said ? ` Reason: ${said}${/[.!?]$/.test(said) ? "" : "."}` : "";
  const byAdmin = actor === "admin";
  const who = byAdmin ? "Partzit support" : c.seller_name;
  if (byAdmin && ["cancel_seller", "accept_return", "reject_return", "deliver"].includes(action)) {
    const what: Record<string, string> = {
      cancel_seller: "cancelled this shipment. Don't pack or ship it.",
      accept_return: "accepted the buyer's return for this shipment.",
      reject_return: "declined the buyer's return for this shipment.",
      deliver: "marked this shipment as delivered.",
    };
    await notify(db, c.seller_user_id, {
      kind: "seller_order_updated",
      title: `Order ${c.number} updated by Partzit`,
      body: `Partzit support ${what[action]}${reason}`,
      link: sellerLink,
    });
  }
  switch (action) {
    case "ship":
      await notify(db, c.buyer_id, {
        kind: "order_shipped",
        title: "Your order is on the way",
        body:
          `${c.seller_name} shipped your parts from order ${c.number}` +
          `${c.carrier ? ` via ${c.carrier}` : ""}${c.tracking_number ? ` (tracking ${c.tracking_number})` : ""}. ` +
          "Your GST invoice is ready on the order page.",
        link: buyerLink,
      });
      break;
    case "deliver":
      await notify(db, c.buyer_id, {
        kind: "order_delivered",
        title: "Delivered",
        body: `Your parts from ${c.seller_name} (order ${c.number}) were delivered. If something doesn't fit, you can request a return from the order page.`,
        link: buyerLink,
      });
      break;
    case "cancel_buyer":
      await notify(db, c.seller_user_id, {
        kind: "seller_order_cancelled",
        title: `Order ${c.number} cancelled`,
        body: `The buyer cancelled this order. Don't pack or ship it.${reason}`,
        link: sellerLink,
      });
      break;
    case "cancel_seller":
      await notify(db, c.buyer_id, {
        kind: "order_cancelled",
        title: "Part of your order was cancelled",
        body: `${byAdmin ? `Partzit support cancelled the items from ${c.seller_name}` : `${c.seller_name} cancelled their items`} in order ${c.number}.${reason} Any online payment for them will be refunded.`,
        link: buyerLink,
      });
      break;
    case "request_return":
      await notify(db, c.seller_user_id, {
        kind: "seller_return_requested",
        title: `Return requested · ${c.number}`,
        body: `The buyer wants to return this shipment.${reason} Arrange pickup and accept or decline the return.`,
        link: sellerLink,
      });
      break;
    case "accept_return":
      await notify(db, c.buyer_id, {
        kind: "return_accepted",
        title: "Return accepted",
        body: `${who} accepted your return for order ${c.number}. Refund details are on the order page.`,
        link: buyerLink,
      });
      break;
    case "reject_return":
      await notify(db, c.buyer_id, {
        kind: "return_declined",
        title: "Return declined",
        body: `${who} declined your return for order ${c.number}.${reason} Contact support if you disagree.`,
        link: buyerLink,
      });
      break;
  }
}

// ---- listings and seller accounts: admin <-> seller -------------------------------------------------

/** The same alert for every active admin (a listing to review, a new seller application). */
async function notifyAdmins(db: Db, n: Notice): Promise<void> {
  for (const a of await db.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id")) {
    await notify(db, Number(a.id), n);
  }
}

async function listingContext(db: Db, productId: number) {
  return db.one(
    `SELECT p.id, p.title, p.stock, s.id AS seller_id, s.user_id AS seller_user_id, s.display_name AS seller_name,
            s.low_stock_threshold
     FROM products p JOIN sellers s ON s.id = p.seller_id WHERE p.id = ?`,
    [productId],
  );
}

/**
 * A listing now waits for review: tell the admins. `edited` = a live (or rejected) listing came back
 * after the seller changed it, rather than a brand-new listing.
 */
export async function listingSubmittedNotice(db: Db, productId: number, edited: boolean): Promise<void> {
  const p = await listingContext(db, productId);
  if (!p) return;
  await notifyAdmins(db, {
    kind: "admin_listing_review",
    title: edited ? "Listing changed, review again" : "New listing to review",
    body: edited
      ? `${p.seller_name} updated "${p.title}". Check the changes before it goes back on sale.`
      : `${p.seller_name} submitted "${p.title}" for review.`,
    link: `/admin/listings/${p.id}`,
  });
}

/** The admin approved, rejected or took down a listing: tell its seller, with the admin's note. */
export async function listingDecisionNotice(db: Db, productId: number, decision: string, note: string | null): Promise<void> {
  const p = await listingContext(db, productId);
  if (!p) return;
  const said = note?.trim() ?? "";
  const reason = said ? ` Reason: ${said}${/[.!?]$/.test(said) ? "" : "."}` : "";
  const messages: Record<string, [string, string, string]> = {
    approve: ["seller_listing_approved", "Listing approved", `"${p.title}" is approved and now live for buyers.`],
    reject: ["seller_listing_rejected", "Listing needs changes", `"${p.title}" wasn't approved.${reason} Edit it and submit again.`],
    takedown: ["seller_listing_removed", "Listing taken down", `"${p.title}" was removed from the store.${reason} Fix it and submit again.`],
  };
  const m = messages[decision];
  if (!m) return;
  await notify(db, Number(p.seller_user_id), { kind: m[0], title: m[1], body: m[2], link: `/seller/listings/${p.id}` });
}

export const LOW_STOCK = 5;

/** Stock just fell to or below the seller's own limit (Shop settings; 0 = they want no notice). */
function crossedLowStock(after: number, before: number, threshold: unknown): boolean {
  const limit = threshold === null || threshold === undefined ? LOW_STOCK : Number(threshold);
  return limit > 0 && after <= limit && before > limit;
}

/** After a sale: tell the seller when a listing just ran out, or just dropped to a few left. */
export async function stockNotice(db: Db, productId: number, soldQuantity: number): Promise<void> {
  const p = await listingContext(db, productId);
  if (!p) return;
  const after = Number(p.stock);
  const before = after + soldQuantity;
  if (after === 0) {
    await notify(db, Number(p.seller_user_id), {
      kind: "seller_out_of_stock",
      title: "Out of stock",
      body: `"${p.title}" just sold out, so buyers can't order it. Add stock to keep it on sale.`,
      link: `/seller/listings/${p.id}`,
    });
  } else if (crossedLowStock(after, before, p.low_stock_threshold)) {
    await notify(db, Number(p.seller_user_id), {
      kind: "seller_low_stock",
      title: "Low stock",
      body: `Only ${after} left of "${p.title}". Add stock before it sells out.`,
      link: `/seller/listings/${p.id}`,
    });
  }
}

/** Someone applied to sell: tell the admins so they can check the KYC details. */
export async function sellerApplicationNotice(db: Db, sellerId: number): Promise<void> {
  const s = await db.one("SELECT id, display_name, city FROM sellers WHERE id = ?", [sellerId]);
  if (!s) return;
  await notifyAdmins(db, {
    kind: "admin_seller_application",
    title: "New seller application",
    body: `${s.display_name}${s.city ? ` (${s.city})` : ""} applied to sell. Check their GST, PAN and bank details.`,
    link: `/admin/sellers/${s.id}`,
  });
}

/** The admin decided on a seller account: tell the seller. */
export async function sellerReviewNotice(db: Db, sellerId: number, decision: string, note: string | null): Promise<void> {
  const s = await db.one("SELECT id, user_id FROM sellers WHERE id = ?", [sellerId]);
  if (!s) return;
  const said = note?.trim() ?? "";
  const reason = said ? ` Reason: ${said}${/[.!?]$/.test(said) ? "" : "."}` : "";
  const messages: Record<string, [string, string, string]> = {
    approve: ["seller_approved", "You're approved to sell", "Your seller account is approved. Add your listings and submit them for review."],
    reject: ["seller_rejected", "Seller application not approved", `Your seller application wasn't approved.${reason} Contact support if you have questions.`],
    suspend: ["seller_suspended", "Seller account suspended", `Your listings are hidden from buyers for now.${reason} Contact support to resolve this.`],
    reinstate: ["seller_reinstated", "Seller account active again", "Your seller account is active again and your live listings are back on sale."],
  };
  const m = messages[decision];
  if (!m) return;
  await notify(db, Number(s.user_id), { kind: m[0], title: m[1], body: m[2], link: "/seller" });
}

// ---- mechanics: admin <-> garage ----------------------------------------------------------------------

/** A garage applied for a mechanic account: tell the admins. */
export async function mechanicApplicationNotice(db: Db, mechanicId: number): Promise<void> {
  const m = await db.one("SELECT id, garage_name, city FROM mechanics WHERE id = ?", [mechanicId]);
  if (!m) return;
  await notifyAdmins(db, {
    kind: "admin_mechanic_application",
    title: "New mechanic application",
    body: `${m.garage_name} (${m.city}) applied for a mechanic account. Approve it and choose a tier.`,
    link: "/admin/mechanics?status=pending",
  });
}

/** The admin approved, rejected, suspended or re-tiered a mechanic: tell the garage. */
export async function mechanicDecisionNotice(db: Db, mechanicId: number, decision: string, note: string | null): Promise<void> {
  const m = await db.one("SELECT user_id, tier FROM mechanics WHERE id = ?", [mechanicId]);
  if (!m) return;
  const said = note?.trim() ?? "";
  const reason = said ? ` Reason: ${said}${/[.!?]$/.test(said) ? "" : "."}` : "";
  const messages: Record<string, [string, string, string]> = {
    approve: ["mechanic_approved", "Mechanic account approved", `Your garage is approved as Tier ${m.tier}. Your trade prices now show on every part.`],
    tier: ["mechanic_tier_changed", `You are now Tier ${m.tier}`, `Your mechanic account moved to Tier ${m.tier}. Your prices have been updated.`],
    reject: ["mechanic_rejected", "Mechanic application not approved", `Your mechanic application wasn't approved.${reason} You can still order at regular prices.`],
    suspend: ["mechanic_suspended", "Mechanic account suspended", `Your trade prices are switched off for now.${reason} Contact support to resolve this.`],
    reinstate: ["mechanic_reinstated", "Mechanic account active again", `Your mechanic account is active again at Tier ${m.tier}.`],
  };
  const msg = messages[decision];
  if (!msg) return;
  await notify(db, Number(m.user_id), { kind: msg[0], title: msg[1], body: msg[2], link: "/mechanic" });
}

/**
 * A courier update from Shiprocket that people should hear about: out for delivery (buyer), and a
 * failed delivery or a parcel coming back (seller, who has to sort it out with the courier).
 */
export async function courierNotice(db: Db, fulfilmentId: number, stage: string, statusText: string): Promise<void> {
  const c = await shipmentContext(db, fulfilmentId);
  if (!c) return;
  if (stage === "out_for_delivery") {
    await notify(db, c.buyer_id, {
      kind: "order_out_for_delivery",
      title: "Out for delivery today",
      body: `Your parts from ${c.seller_name} (order ${c.number}) are out for delivery${c.carrier ? ` with ${c.carrier}` : ""}. Keep your phone handy.`,
      link: `/orders/${c.order_id}`,
    });
  } else if (stage === "failed" || stage === "rto") {
    await notify(db, c.seller_user_id, {
      kind: "seller_delivery_problem",
      title: stage === "rto" ? `Parcel returning · ${c.number}` : `Delivery problem · ${c.number}`,
      body: `Courier update: ${statusText}. ${stage === "rto" ? "The parcel is coming back to you." : "Check the shipment in Shiprocket and contact the buyer if needed."}`,
      link: `/seller/orders/${c.id}`,
    });
  }
}

/** Return pickup progress: booked and out for pickup go to the buyer; arrived and problems to the seller. */
export async function returnCourierNotice(db: Db, fulfilmentId: number, stage: "booked" | "out_for_pickup" | "arrived" | "failed", statusText = ""): Promise<void> {
  const c = await db.one(
    `SELECT f.id, f.order_id, f.return_awb, f.return_carrier, o.number, o.buyer_id, s.user_id AS seller_user_id, ${SELLER_LABEL_SQL} AS seller_name
     FROM fulfilments f JOIN orders o ON o.id = f.order_id JOIN sellers s ON s.id = f.seller_id WHERE f.id = ?`,
    [fulfilmentId],
  );
  if (!c) return;
  const courier = c.return_carrier ? `${c.return_carrier} (tracking ${c.return_awb})` : "The courier";
  if (stage === "booked") {
    await notify(db, Number(c.buyer_id), {
      kind: "return_pickup_booked",
      title: `Return pickup booked · ${c.number}`,
      body: `${courier} will collect the parts for ${c.seller_name}. Pack them in the original box with all accessories and keep it ready.`,
      link: `/orders/${c.order_id}`,
    });
  } else if (stage === "out_for_pickup") {
    await notify(db, Number(c.buyer_id), {
      kind: "return_pickup_today",
      title: "Return pickup today",
      body: `${courier} is coming today to collect your return for order ${c.number}. Keep the packed parts ready.`,
      link: `/orders/${c.order_id}`,
    });
  } else if (stage === "arrived") {
    await notify(db, Number(c.seller_user_id), {
      kind: "seller_return_arrived",
      title: `Return parcel delivered to you · ${c.number}`,
      body: "Check the parts, then accept the return to refund the buyer, or decline it with a reason.",
      link: `/seller/orders/${c.id}`,
    });
  } else {
    await notify(db, Number(c.seller_user_id), {
      kind: "seller_return_problem",
      title: `Return pickup problem · ${c.number}`,
      body: `Courier update: ${statusText}. Check the return in Shiprocket and contact the buyer if needed.`,
      link: `/seller/orders/${c.id}`,
    });
  }
}

const rs = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

/** A cash on delivery return was accepted: tell the buyer when to expect the money and the admins to send it. */
export async function codRefundDueNotices(db: Db, r: { fulfilmentId: number; orderNumber: string; buyerId: number; amountPaise: number; upi: string | null }): Promise<void> {
  await notify(db, r.buyerId, {
    kind: "order_refund_due",
    title: `Return accepted · refund ${rs(r.amountPaise)}`,
    body: r.upi ? `Partzit will send ${rs(r.amountPaise)} to ${r.upi} within 3 working days.` : `Partzit will contact you to send ${rs(r.amountPaise)} back.`,
    link: "/account/orders",
  });
  const admins = await db.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id");
  for (const a of admins) {
    await notify(db, Number(a.id), {
      kind: "admin_refund_due",
      title: `Send ${rs(r.amountPaise)} refund · ${r.orderNumber}`,
      body: r.upi ? `Cash on delivery return. Pay the buyer by UPI to ${r.upi}, then record the reference.` : "Cash on delivery return. The buyer gave no UPI ID: contact them, pay, then record the reference.",
      link: "/admin/refunds",
    });
  }
}

/** The admin sent a cash on delivery refund. */
export async function codRefundPaidNotice(db: Db, buyerId: number, orderNumber: string, amountPaise: number, reference: string): Promise<void> {
  await notify(db, buyerId, {
    kind: "order_refund_sent",
    title: `Refund sent · ${rs(amountPaise)}`,
    body: `${rs(amountPaise)} for order ${orderNumber} was sent to you. Reference ${reference}.`,
    link: "/account/orders",
  });
}
