// Mechanics (garages): apply for a trade account, and the data behind the quick-order counter.
// A mechanic is an ordinary shopper (or seller) account with a `mechanics` row, so the cart, checkout and
// order routes are the shopper ones; the cart simply prices at the tier discount once an admin approves.
// One login can be shopper, seller and mechanic at once; only admin accounts can't be mechanics.

import { z } from "zod";
import { type Row, utcnow } from "../db.js";
import { ApiError, api, conflict, notFound, pathInt } from "../http.js";
import { PRODUCT_CARD_SELECT, cardOut, variantsByIds } from "../services/catalog.js";
import { STATUS_LABEL } from "../services/commerce.js";
import { mechanicTerms, tierRules } from "../services/mechanics.js";
import { mechanicApplicationNotice } from "../services/notify.js";
import { Phone, Pincode, State, Text, optional } from "../util.js";

const ApplyIn = z.object({
  garage_name: Text(2, 80),
  phone: Phone,
  line1: Text(3, 120),
  landmark: optional(Text(0, 80)),
  city: Text(2, 60),
  state: State,
  pincode: Pincode,
});

async function profile(db: { one: (sql: string, params?: unknown[]) => Promise<Row | null> }, userId: number) {
  return db.one(
    "SELECT id, garage_name, phone, city, state, pincode, status, tier, note, approved_at, created_at FROM mechanics WHERE user_id = ?",
    [userId],
  );
}

/** Apply for a mechanic account. The garage address is saved as a delivery address if there is none yet. */
api.route("POST", "/api/mechanic/apply", { auth: "user", body: ApplyIn, rate: "seller_apply", status: 201 }, async (ctx) => {
  const user = ctx.requireUser();
  if (user.role === "admin") {
    throw new ApiError(403, "forbidden", "Admin accounts can't be mechanic accounts. Use a separate account.");
  }
  if (await ctx.db.scalar("SELECT 1 FROM mechanics WHERE user_id = ?", [user.id])) {
    throw conflict("This account already has a mechanic profile.", "already_applied");
  }
  const b = ctx.body;
  const now = utcnow();
  const id = await ctx.db.insert(
    `INSERT INTO mechanics (user_id, garage_name, phone, city, state, pincode, status, tier, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', 1, ?, ?)`,
    [user.id, b.garage_name, b.phone, b.city, b.state, b.pincode, now, now],
  );
  if (!(await ctx.db.scalar("SELECT 1 FROM addresses WHERE user_id = ?", [user.id]))) {
    const owner = await ctx.db.one("SELECT full_name FROM users WHERE id = ?", [user.id]);
    await ctx.db.execute(
      `INSERT INTO addresses (user_id, full_name, phone, line1, line2, landmark, city, state, pincode, is_default, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, true, ?)`,
      [user.id, owner?.full_name ?? b.garage_name, b.phone, b.garage_name, b.line1, b.landmark, b.city, b.state, b.pincode, now],
    );
  }
  if (!(await ctx.db.scalar("SELECT phone FROM users WHERE id = ?", [user.id]))) {
    await ctx.db.execute("UPDATE users SET phone = ? WHERE id = ?", [b.phone, user.id]);
  }
  await ctx.audit("mechanic.applied", "mechanic", id, { garage_name: b.garage_name, city: b.city });
  await mechanicApplicationNotice(ctx.db, id);
  return profile(ctx.db, user.id);
});

/**
 * What counts towards a mechanic's savings and spend (one place, so every period uses the same rule).
 *
 * Rule, line by line (order_items joined to their shipment):
 *   * the order must be paid or cash-on-delivery: payment_status 'pending' (online, not paid yet) and
 *     'failed' are left out. COD orders are 'cod_due' / 'cod_collected', so they count.
 *   * the shipment must be live: 'pending_payment' (unpaid), 'cancelled' and 'returned' are left out.
 *     So a fully cancelled or fully returned order adds no orders, spend or discount, and a partly
 *     cancelled order only counts the parts that were kept. 'return_requested' still counts until the
 *     return is completed.
 *   * saved = (list price - trade price) x quantity. list_price_paise is NULL when no trade discount
 *     applied (bought before approval), so those lines save 0.
 *   * spent = what was charged for those parts (line_total_paise, after the discount), without delivery.
 * Months are calendar months in India time.
 */
const SAVINGS_LINES = `
  SELECT o.id, o.mechanic_tier, (o.created_at AT TIME ZONE 'Asia/Kolkata') AS local_at,
         SUM(oi.line_total_paise) AS spent,
         SUM((COALESCE(oi.list_price_paise, oi.unit_price_paise) - oi.unit_price_paise) * oi.quantity) AS saved
  FROM orders o
  JOIN fulfilments f ON f.order_id = o.id
  JOIN order_items oi ON oi.fulfilment_id = f.id
  WHERE o.buyer_id = ?
    AND o.payment_status NOT IN ('pending', 'failed')
    AND f.status NOT IN ('pending_payment', 'cancelled', 'returned')
  GROUP BY o.id, o.mechanic_tier, o.created_at`;

const SAVINGS_SQL = `
  WITH live AS (${SAVINGS_LINES}),
       m AS (SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Kolkata') AS this_start)
  SELECT COUNT(*) FILTER (WHERE live.local_at >= m.this_start) AS month_orders,
         COALESCE(SUM(live.spent) FILTER (WHERE live.local_at >= m.this_start), 0) AS month_spent,
         COALESCE(SUM(live.saved) FILTER (WHERE live.local_at >= m.this_start), 0) AS month_saved,
         COUNT(*) FILTER (WHERE live.local_at >= m.this_start - interval '1 month' AND live.local_at < m.this_start) AS last_orders,
         COALESCE(SUM(live.spent) FILTER (WHERE live.local_at >= m.this_start - interval '1 month' AND live.local_at < m.this_start), 0) AS last_spent,
         COALESCE(SUM(live.saved) FILTER (WHERE live.local_at >= m.this_start - interval '1 month' AND live.local_at < m.this_start), 0) AS last_saved,
         COUNT(live.id) AS all_orders, COALESCE(SUM(live.spent), 0) AS all_spent, COALESCE(SUM(live.saved), 0) AS all_saved
  FROM m LEFT JOIN live ON true`;

/** All-time savings split by the tier each order was placed at (orders.mechanic_tier; NULL = before approval). */
const SAVINGS_BY_TIER_SQL = `
  WITH live AS (${SAVINGS_LINES})
  SELECT mechanic_tier AS tier, COUNT(*) AS orders, SUM(spent) AS spent, SUM(saved) AS saved
  FROM live WHERE mechanic_tier IS NOT NULL GROUP BY mechanic_tier ORDER BY mechanic_tier`;

/**
 * Orders by where they stand. Same groups as the shopper's order list (an order with shipments in two
 * states counts in both), with "to pay" split out of "in progress".
 */
const STATUS_COUNTS_SQL = `
  SELECT COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM fulfilments f WHERE f.order_id = o.id AND f.status = 'pending_payment')) AS to_pay,
         COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM fulfilments f WHERE f.order_id = o.id AND f.status IN ('placed', 'packed', 'shipped'))) AS in_progress,
         COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM fulfilments f WHERE f.order_id = o.id AND f.status = 'delivered')) AS delivered,
         COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM fulfilments f WHERE f.order_id = o.id AND f.status IN ('return_requested', 'returned'))) AS returns,
         COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM fulfilments f WHERE f.order_id = o.id AND f.status = 'cancelled')) AS cancelled
  FROM orders o WHERE o.buyer_id = ?`;

/** How far each live shipment status has got. Cancelled / returned / return requested sit outside this. */
const PROGRESS: Record<string, number> = { pending_payment: 0, placed: 1, packed: 2, shipped: 3, delivered: 4 };

/**
 * One precise line for an order made of several shipments: "Shipped" when they agree, otherwise
 * "2 of 3 shipped" (how many reached the furthest step), plus any that were cancelled or returned.
 */
function orderStatusLabel(statuses: string[]): string {
  if (statuses.length === 0) return "";
  const distinct = [...new Set(statuses)];
  if (distinct.length === 1) return STATUS_LABEL[distinct[0]!] ?? distinct[0]!;
  const live = statuses.filter((s) => s in PROGRESS);
  const parts: string[] = [];
  if (live.length > 0) {
    const furthest = live.reduce((a, b) => (PROGRESS[b]! > PROGRESS[a]! ? b : a));
    const reached = live.filter((s) => s === furthest).length;
    const label = (STATUS_LABEL[furthest] ?? furthest).toLowerCase();
    parts.push(reached === live.length ? STATUS_LABEL[furthest] ?? furthest : `${reached} of ${live.length} ${label}`);
  }
  for (const s of ["return_requested", "returned", "cancelled"]) {
    const n = statuses.filter((x) => x === s).length;
    if (n) parts.push(`${n} ${(STATUS_LABEL[s] ?? s).toLowerCase()}`);
  }
  return parts.join(" · ");
}

const periodOut = (orders: unknown, spent: unknown, saved: unknown) => ({ orders: Number(orders), spent_paise: Number(spent), saved_paise: Number(saved) });

/**
 * Everything the quick-order counter needs in one call: the mechanic's status and terms, saved cars,
 * the default delivery address, the parts they order most, their latest orders (to order again),
 * what the trade discount has saved them and how many orders stand where.
 */
api.route("GET", "/api/mechanic/home", { auth: "user" }, async (ctx) => {
  const user = ctx.requireUser();
  const me = await profile(ctx.db, user.id);
  if (!me) throw notFound("Mechanic account");
  const terms = await mechanicTerms(ctx.db, ctx.settings, user.id);
  const [garage, address, frequentRows, orders, savings, byTier, counts] = await Promise.all([
    ctx.db.all("SELECT id, variant_id, year, nickname FROM garage_vehicles WHERE user_id = ? ORDER BY id DESC LIMIT 8", [user.id]),
    ctx.db.one(
      "SELECT id, full_name, phone, line1, line2, landmark, city, state, pincode FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id LIMIT 1",
      [user.id],
    ),
    ctx.db.all(
      `${PRODUCT_CARD_SELECT} JOIN (
           SELECT oi.product_id, SUM(oi.quantity) AS bought, MAX(o.id) AS last_order
           FROM order_items oi JOIN fulfilments f ON f.id = oi.fulfilment_id JOIN orders o ON o.id = f.order_id
           WHERE o.buyer_id = ? AND f.status <> 'cancelled' GROUP BY oi.product_id
         ) mine ON mine.product_id = p.id
       WHERE p.status = 'active' AND s.kyc_status = 'approved' AND p.stock > 0
       ORDER BY mine.bought DESC, mine.last_order DESC LIMIT 12`,
      [user.id],
    ),
    ctx.db.all(
      "SELECT id, number, created_at, total_paise, payment_method, mechanic_tier, mechanic_discount_paise FROM orders WHERE buyer_id = ? ORDER BY id DESC LIMIT 6",
      [user.id],
    ),
    ctx.db.one(SAVINGS_SQL, [user.id]),
    ctx.db.all(SAVINGS_BY_TIER_SQL, [user.id]),
    ctx.db.one(STATUS_COUNTS_SQL, [user.id]),
  ]);
  const variants = new Map((await variantsByIds(ctx.db, garage.map((g) => Number(g.variant_id)))).map((v) => [v.id, v]));
  // The latest orders' parts and shipment statuses in two queries, not two per order.
  const orderIds = orders.map((o) => Number(o.id));
  const [itemRows, shipmentRows] = orderIds.length
    ? await Promise.all([
        ctx.db.all(
          `SELECT f.order_id, oi.product_id, oi.title, oi.part_number, oi.quantity
           FROM order_items oi JOIN fulfilments f ON f.id = oi.fulfilment_id WHERE f.order_id = ANY(?::bigint[]) ORDER BY oi.id`,
          [orderIds],
        ),
        ctx.db.all("SELECT order_id, status FROM fulfilments WHERE order_id = ANY(?::bigint[]) ORDER BY id", [orderIds]),
      ])
    : [[], []];
  const recent: Row[] = orders.map((o) => {
    const { mechanic_discount_paise, ...rest } = o;
    return {
      ...rest,
      discount_paise: Number(mechanic_discount_paise ?? 0),
      status_label: orderStatusLabel(shipmentRows.filter((f) => Number(f.order_id) === Number(o.id)).map((f) => String(f.status))),
      items: itemRows
        .filter((i) => Number(i.order_id) === Number(o.id))
        .map((i) => ({ product_id: i.product_id, title: i.title, part_number: i.part_number, quantity: i.quantity })),
    };
  });
  return {
    mechanic: me,
    terms: terms ? { tier: terms.tier, discount_bps: terms.discountBps } : null,
    tiers: (await tierRules(ctx.db, ctx.settings)).map((t) => ({ tier: t.tier, discount_bps: t.discount_bps })),
    garage: garage.flatMap((g) => { const v = variants.get(Number(g.variant_id)); return v ? [{ id: g.id, year: g.year, nickname: g.nickname, variant: v }] : []; }),
    address,
    frequent: frequentRows.map((r) => cardOut(r)),
    recent_orders: recent,
    savings: {
      this_month: periodOut(savings?.month_orders ?? 0, savings?.month_spent ?? 0, savings?.month_saved ?? 0),
      last_month: periodOut(savings?.last_orders ?? 0, savings?.last_spent ?? 0, savings?.last_saved ?? 0),
      all_time: periodOut(savings?.all_orders ?? 0, savings?.all_spent ?? 0, savings?.all_saved ?? 0),
      by_tier: byTier.map((t) => ({ tier: Number(t.tier), ...periodOut(t.orders, t.spent, t.saved) })),
    },
    order_counts: {
      to_pay: Number(counts?.to_pay ?? 0),
      in_progress: Number(counts?.in_progress ?? 0),
      delivered: Number(counts?.delivered ?? 0),
      returns: Number(counts?.returns ?? 0),
      cancelled: Number(counts?.cancelled ?? 0),
    },
  };
});

/** "Order again": put a past order's parts back in the cart (as many as are still in stock). */
api.route("POST", "/api/mechanic/reorder/{order_id:int}", { auth: "buyer", rate: "write" }, async (ctx) => {
  const user = ctx.requireUser();
  const orderId = pathInt(ctx, "order_id");
  if (!(await ctx.db.scalar("SELECT 1 FROM orders WHERE id = ? AND buyer_id = ?", [orderId, user.id]))) throw notFound("Order");
  const items = await ctx.db.all(
    `SELECT oi.product_id, SUM(oi.quantity) AS quantity, p.stock
     FROM order_items oi JOIN fulfilments f ON f.id = oi.fulfilment_id
     JOIN products p ON p.id = oi.product_id JOIN sellers s ON s.id = p.seller_id
     WHERE f.order_id = ? AND p.status = 'active' AND s.kyc_status = 'approved' AND p.stock > 0 AND s.user_id <> ?
     GROUP BY oi.product_id, p.stock`,
    [orderId, user.id],
  );
  let added = 0;
  const now = utcnow();
  for (const i of items) {
    const quantity = Math.min(20, Number(i.stock), Number(i.quantity));
    await ctx.db.execute(
      `INSERT INTO cart_items (user_id, product_id, quantity, added_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id, product_id) DO UPDATE SET quantity = LEAST(20, ?, GREATEST(cart_items.quantity, excluded.quantity))`,
      [user.id, i.product_id, quantity, now, Number(i.stock)],
    );
    added += 1;
  }
  return { added, skipped: Math.max(0, Number(await ctx.db.scalar("SELECT COUNT(DISTINCT oi.product_id) FROM order_items oi JOIN fulfilments f ON f.id = oi.fulfilment_id WHERE f.order_id = ?", [orderId])) - added) };
});
