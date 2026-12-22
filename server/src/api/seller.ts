// Seller portal: onboarding, dashboard, listings, photos, CSV import, order fulfilment, payouts.

import { z } from "zod";
import { DAY, type Row, utcnow } from "../db.js";
import { ApiError, type Ctx, RawResponse, api, conflict, notFound, pageMeta, paginate, pathInt } from "../http.js";
import { VARIANT_SELECT, mediaUrl, variantOut } from "../services/catalog.js";
import { STATUS_LABEL, ensureCan, getSettings, refundFulfilment, restock, transition } from "../services/commerce.js";
import { COLUMNS, applyImport, parseImport, toCsv } from "../services/csv_import.js";
import { type ListingData, listingEditable, saveListing, setStatus } from "../services/listings.js";
import { listingSubmittedNotice, sellerApplicationNotice } from "../services/notify.js";
import { depositOut } from "../services/deposit.js";
import { applyCourierUpdate, applyReturnCourierUpdate, bookReturnPickup, cancelShiprocket, deliverFulfilment, returnPickupOut, shipWithShiprocket } from "../services/shipping.js";
import { courierStage, courierStatusLabel, shippingGateway } from "../services/shiprocket.js";
import { isProduction } from "../config.js";
import { storeImage } from "../services/media.js";
import { newShortCode } from "../services/seller-code.js";
import { GSTIN, IFSC, Int, LongText, PAN, Phone, Pincode, QueryBool, State, Text, optional } from "../util.js";
import { userPayload } from "./auth.js";
import { fulfilmentOut, invoiceResponse } from "./orders.js";

const pattern = (re: RegExp, source: string) => z.string().regex(re, `String should match pattern '${source}'`);

/** Query-string enum where "" means "not given" (pydantic `mode="before"` blank validator). */
function blankEnum<T extends [string, ...string[]]>(values: T) {
  return z.preprocess(
    (v) => (v === "" || v === undefined ? null : v),
    z.enum(values, { errorMap: () => ({ message: `Input should be ${quoteList(values)}` }) }).nullable(),
  );
}

function quoteList(values: readonly string[]): string {
  const quoted = values.map((v) => `'${v}'`);
  return quoted.length > 1 ? `${quoted.slice(0, -1).join(", ")} or ${quoted[quoted.length - 1]}` : quoted[0];
}

// ---- onboarding -------------------------------------------------------------------------------------

const ApplyFields = z.object({
  business_name: Text(3, 120),
  display_name: Text(3, 60),
  gstin: GSTIN,
  pan: PAN,
  phone: Phone,
  address_line: Text(5, 200),
  city: Text(2, 60),
  state: State,
  pincode: Pincode,
  bank_account_name: Text(3, 120),
  bank_account_number: z.string().regex(/^\d{9,18}$/, "Enter your bank account number (9 to 18 digits)"),
  bank_ifsc: IFSC,
});

// The PAN/GSTIN cross-check runs only once every field is valid (like a pydantic model_validator).
export const ApplyIn = z.unknown().transform((value, ctx) => {
  const parsed = ApplyFields.safeParse(value);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) ctx.addIssue({ ...issue, code: z.ZodIssueCode.custom });
    return z.NEVER;
  }
  if (parsed.data.gstin.slice(2, 12) !== parsed.data.pan) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "PAN must match the PAN inside your GSTIN (characters 3–12)" });
    return z.NEVER;
  }
  return parsed.data;
});

api.route("POST", "/api/seller/apply", { auth: "user", body: ApplyIn, rate: "seller_apply", status: 201 }, async (ctx) => {
  const user = ctx.requireUser();
  const body = ctx.body;
  if (user.role === "admin") throw new ApiError(403, "forbidden", "Admin accounts can't register as sellers.");
  if (user.sellerId !== null) throw conflict("This account already has a seller profile.", "already_seller");
  if (await ctx.db.scalar("SELECT 1 FROM sellers WHERE gstin = ?", [body.gstin])) {
    throw new ApiError(409, "gstin_taken", "This GSTIN is already registered.", {
      fields: { gstin: "This GSTIN is already registered." },
    });
  }
  const sellerId = await ctx.db.insert(
    `INSERT INTO sellers (user_id, business_name, display_name, gstin, pan, phone, address_line, city, state,
         pincode, bank_account_name, bank_account_last4, bank_ifsc, kyc_status, created_at, short_code)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    [
      user.id,
      body.business_name,
      body.display_name,
      body.gstin,
      body.pan,
      body.phone,
      body.address_line,
      body.city,
      body.state,
      body.pincode,
      body.bank_account_name,
      body.bank_account_number.slice(-4),
      body.bank_ifsc,
      utcnow(),
      await newShortCode(ctx.db, body.display_name),
    ],
  );
  await ctx.db.execute("UPDATE users SET role = 'seller', updated_at = ? WHERE id = ?", [utcnow(), user.id]);
  await sellerApplicationNotice(ctx.db, sellerId);
  await ctx.audit("seller.applied", "seller", sellerId, { gstin: body.gstin });
  return userPayload(ctx.db, user.id);
});

const PROFILE_FIELDS = [
  "id",
  "business_name",
  "display_name",
  "gstin",
  "pan",
  "phone",
  "address_line",
  "city",
  "state",
  "pincode",
  "bank_account_name",
  "bank_account_last4",
  "bank_ifsc",
  "kyc_status",
  "kyc_note",
  "rating_avg",
  "rating_count",
  "low_stock_threshold",
  "created_at",
  "reviewed_at",
];

async function profile(ctx: Ctx): Promise<Row> {
  const row = await ctx.db.one(`SELECT ${PROFILE_FIELDS.join(", ")} FROM sellers WHERE id = ?`, [ctx.sellerId()]);
  if (!row) throw new Error("seller profile missing");
  return row;
}

api.route("GET", "/api/seller/profile", { auth: "seller" }, async (ctx) => profile(ctx));

const ProfileIn = z.object({
  display_name: Text(3, 60),
  phone: Phone,
  address_line: Text(5, 200),
  city: Text(2, 60),
  state: State,
  pincode: Pincode,
  // When shoppers see "Only N left" and the seller gets a low-stock notice. 0 = off. Optional so
  // older clients that don't send it keep the current value.
  low_stock_threshold: z.coerce.number().int().min(0).max(100).optional(),
});

api.route("PATCH", "/api/seller/profile", { auth: "seller", body: ProfileIn, rate: "write" }, async (ctx) => {
  const b = ctx.body;
  await ctx.db.execute(
    "UPDATE sellers SET display_name=?, phone=?, address_line=?, city=?, state=?, pincode=? WHERE id=?",
    [b.display_name, b.phone, b.address_line, b.city, b.state, b.pincode, ctx.sellerId()],
  );
  if (b.low_stock_threshold !== undefined) {
    await ctx.db.execute("UPDATE sellers SET low_stock_threshold=? WHERE id=?", [b.low_stock_threshold, ctx.sellerId()]);
  }
  return profile(ctx);
});

// ---- dashboard -----------------------------------------------------------------------------------------

const LIVE = "('placed','packed','shipped','delivered','return_requested')";
const SELLER_STATUSES = ["placed", "packed", "shipped", "delivered", "return_requested", "returned", "cancelled"];

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

api.route("GET", "/api/seller/dashboard", { auth: "seller" }, async (ctx) => {
  const sellerId = ctx.sellerId();
  const nowMs = Date.now();
  const since = new Date(nowMs - 30 * DAY).toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const kpis = await ctx.db.one(
    `SELECT
       COALESCE((SELECT SUM(items_paise) FROM fulfilments WHERE seller_id = ? AND status IN ${LIVE} AND created_at >= ?), 0) AS sales_30d,
       (SELECT COUNT(*) FROM fulfilments WHERE seller_id = ? AND status IN ${LIVE} AND created_at >= ?) AS orders_30d,
       (SELECT COUNT(*) FROM fulfilments WHERE seller_id = ? AND status IN ('placed','packed')) AS to_ship,
       (SELECT COUNT(*) FROM fulfilments WHERE seller_id = ? AND status = 'placed') AS to_pack,
       (SELECT COUNT(*) FROM fulfilments WHERE seller_id = ? AND status = 'packed') AS packed,
       (SELECT COUNT(*) FROM fulfilments WHERE seller_id = ? AND status = 'return_requested') AS returns_open,
       (SELECT COUNT(*) FROM products WHERE seller_id = ? AND status = 'active') AS active_listings,
       (SELECT COUNT(*) FROM products WHERE seller_id = ? AND status = 'pending') AS pending_listings,
       (SELECT COUNT(*) FROM products WHERE seller_id = ? AND status = 'rejected') AS rejected_listings,
       (SELECT COUNT(*) FROM products pr WHERE pr.seller_id = ? AND pr.status = 'active' AND pr.stock <= (SELECT s.low_stock_threshold FROM sellers s WHERE s.id = pr.seller_id)) AS low_stock,
       (SELECT low_stock_threshold FROM sellers WHERE id = ?) AS low_stock_threshold`,
    [sellerId, since, sellerId, since, sellerId, sellerId, sellerId, sellerId, sellerId, sellerId, sellerId, sellerId, sellerId],
  );
  const days = await ctx.db.all(
    `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, SUM(items_paise) AS sales, COUNT(*) AS orders
     FROM fulfilments WHERE seller_id = ? AND status IN ${LIVE} AND created_at >= ? GROUP BY 1 ORDER BY 1`,
    [sellerId, since],
  );
  const byDay = new Map(days.map((d) => [d.day as string, d]));
  const series = [];
  for (let offset = 29; offset >= 0; offset--) {
    const day = isoDay(new Date(nowMs - offset * DAY));
    const d = byDay.get(day);
    series.push({ day, sales_paise: d?.sales || 0, orders: d?.orders || 0 });
  }
  const top = await ctx.db.all(
    `SELECT oi.product_id, (array_agg(oi.title ORDER BY oi.id DESC))[1] AS title,
            (array_agg(oi.part_number ORDER BY oi.id DESC))[1] AS part_number,
            SUM(oi.quantity) AS units, SUM(oi.line_total_paise) AS revenue
     FROM order_items oi JOIN fulfilments f ON f.id = oi.fulfilment_id
     WHERE f.seller_id = ? AND f.status IN ${LIVE} AND f.created_at >= ?
     GROUP BY oi.product_id ORDER BY revenue DESC LIMIT 5`,
    [sellerId, since],
  );
  const queue = await ctx.db.all(
    `SELECT f.id, f.status, f.items_paise, f.created_at, o.number, o.ship_city,
            (SELECT SUM(quantity) FROM order_items WHERE fulfilment_id = f.id) AS units
     FROM fulfilments f JOIN orders o ON o.id = f.order_id
     WHERE f.seller_id = ? AND f.status IN ('placed','packed','return_requested') ORDER BY f.created_at LIMIT 6`,
    [sellerId],
  );
  // 30-day breakdown by status (unpaid online orders excluded). value_paise is items only, so the live
  // statuses add up to kpis.sales_30d.
  const statusRows = await ctx.db.all(
    `SELECT status, COUNT(*) AS n, COALESCE(SUM(items_paise), 0) AS value
     FROM fulfilments WHERE seller_id = ? AND status != 'pending_payment' AND created_at >= ? GROUP BY status`,
    [sellerId, since],
  );
  const byStatus = new Map(statusRows.map((r) => [r.status as string, r]));
  const breakdown = SELLER_STATUSES.map((s) => ({
    status: s,
    label: STATUS_LABEL[s] ?? s,
    orders: Number(byStatus.get(s)?.n ?? 0),
    value_paise: Number(byStatus.get(s)?.value ?? 0),
    counted_in_sales: s !== "cancelled" && s !== "returned",
  }));
  const allOrders = breakdown.reduce((n, b) => n + b.orders, 0);
  const money = await ctx.db.one(
    `SELECT COALESCE(SUM(items_paise), 0) AS items, COALESCE(SUM(shipping_paise), 0) AS shipping,
            COALESCE(SUM(commission_paise), 0) AS commission, COALESCE(SUM(tcs_paise), 0) AS tcs
     FROM fulfilments WHERE seller_id = ? AND status IN ${LIVE} AND created_at >= ?`,
    [sellerId, since],
  );
  const items = Number(money?.items ?? 0);
  const shipping = Number(money?.shipping ?? 0);
  const commission = Number(money?.commission ?? 0);
  const tcs = Number(money?.tcs ?? 0);
  const lines = await payoutLines(ctx, sellerId);
  const sumNet = (rows: Row[]) => rows.reduce((s, r) => s + Number(r.net_paise), 0);
  // The earliest day a line inside the return window becomes payable, and how much becomes payable that day.
  let nextDay: string | null = null;
  for (const r of lines.holding) if (nextDay === null || String(r.payable_at) < nextDay) nextDay = String(r.payable_at);
  const nextDate = nextDay ? nextDay.slice(0, 10) : null;
  const nextLines = nextDate ? lines.holding.filter((r) => String(r.payable_at).slice(0, 10) === nextDate) : [];
  return {
    kpis,
    series,
    top_products: top,
    queue: queue.map((q) => ({ ...q, status_label: STATUS_LABEL[q.status] })),
    breakdown,
    earnings: {
      items_paise: items,
      shipping_paise: shipping,
      commission_paise: commission,
      tcs_paise: tcs,
      net_paise: items + shipping - commission - tcs,
    },
    rates: {
      orders: allOrders,
      cancelled: Number(byStatus.get("cancelled")?.n ?? 0),
      returns: Number(byStatus.get("return_requested")?.n ?? 0) + Number(byStatus.get("returned")?.n ?? 0),
    },
    payout: {
      due_now_paise: sumNet(lines.eligible),
      due_now_count: lines.eligible.length,
      on_hold_paise: sumNet(lines.on_hold),
      on_hold_count: lines.on_hold.length,
      in_window_paise: sumNet(lines.holding),
      in_window_count: lines.holding.length,
      next_payable_at: nextDay,
      next_payable_paise: sumNet(nextLines),
      next_payable_count: nextLines.length,
      return_window_days: lines.return_window_days,
    },
  };
});

// ---- listings ---------------------------------------------------------------------------------------

const SpecIn = z.object({
  label: Text(1, 40),
  value: Text(1, 120),
});

const GST_RATES = new Set([0, 500, 1200, 1800, 2800]);

/** Photos per listing. Each is stored as WebP (1600 px max + a 480 px thumbnail) by services/media.ts. */
export const MAX_LISTING_PHOTOS = 5;

/** Positive ids, de-duplicated keeping the first occurrence. */
function uniquePositive(max: number, tooMany?: string) {
  return z
    .array(Int)
    .max(max, tooMany)
    .default([])
    .transform((v, ctx) => {
      if (v.some((i) => i <= 0)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid selection" });
        return z.NEVER;
      }
      return [...new Set(v)];
    });
}

export const ListingIn = z.object({
  title: Text(8, 150),
  sku: pattern(/^[A-Za-z0-9._-]{2,40}$/, "^[A-Za-z0-9._-]{2,40}$"),
  category_id: Int.pipe(z.number().gt(0)),
  brand_id: Int.pipe(z.number().gt(0)),
  part_number: Text(3, 40),
  oem_numbers: z.array(Text(3, 40)).max(20).default([]),
  condition: z
    .enum(["new", "oem_genuine"], { errorMap: () => ({ message: "Input should be 'new' or 'oem_genuine'" }) })
    .default("new"),
  price_paise: Int.pipe(z.number().gte(100).lte(100_000_000)),
  mrp_paise: Int.pipe(z.number().gte(100).lte(100_000_000)),
  stock: Int.pipe(z.number().gte(0).lte(100_000)),
  gst_rate_bps: Int.refine((v) => GST_RATES.has(v), "Input should be 0, 500, 1200, 1800 or 2800").default(1800),
  hsn_code: pattern(/^\d{4,8}$/, "^\\d{4,8}$").default("8708"),
  warranty_months: Int.pipe(z.number().gte(0).lte(120)).default(0),
  weight_grams: Int.pipe(z.number().gte(1).lte(100_000)).default(500),
  // Packed box size (cm). Optional so older clients and imports keep the stored size.
  length_cm: optional(Int.pipe(z.number().gte(1).lte(300))),
  breadth_cm: optional(Int.pipe(z.number().gte(1).lte(300))),
  height_cm: optional(Int.pipe(z.number().gte(1).lte(300))),
  description: LongText(0, 4000).default(""),
  specs: z.array(SpecIn).max(20).default([]),
  is_universal: z.boolean().default(false),
  variant_ids: uniquePositive(600),
  image_ids: uniquePositive(MAX_LISTING_PHOTOS, `Keep ${MAX_LISTING_PHOTOS} photos at most. Remove the extra ones.`),
  submit: z.boolean().default(false),
});
type ListingInT = z.output<typeof ListingIn>;

function toData(b: ListingInT): ListingData {
  return {
    title: b.title,
    sku: b.sku,
    categoryId: b.category_id,
    brandId: b.brand_id,
    partNumber: b.part_number,
    condition: b.condition,
    pricePaise: b.price_paise,
    mrpPaise: b.mrp_paise,
    stock: b.stock,
    gstRateBps: b.gst_rate_bps,
    hsnCode: b.hsn_code,
    warrantyMonths: b.warranty_months,
    weightGrams: b.weight_grams,
    packageCm: b.length_cm && b.breadth_cm && b.height_cm ? [b.length_cm, b.breadth_cm, b.height_cm] : undefined,
    description: b.description,
    isUniversal: b.is_universal,
    oemNumbers: [...b.oem_numbers],
    specs: b.specs.map((s) => [s.label, s.value] as [string, string]),
    variantIds: b.variant_ids,
    imageIds: b.image_ids,
  };
}

const ListingsQuery = z.object({
  status: blankEnum(["draft", "pending", "active", "rejected", "archived", "low_stock"]),
  q: z.string().max(2000).default("").transform((s) => s.trim().slice(0, 80)), // longer text is cut, not refused
  page: Int.pipe(z.number().gte(1).lte(1000)).default(1),
  per_page: Int.pipe(z.number().gte(1).lte(100)).default(20),
});

function likePattern(q: string): string {
  return `%${q.replace(/([%_\\])/g, "\\$1")}%`;
}

api.route("GET", "/api/seller/products", { auth: "seller", query: ListingsQuery }, async (ctx) => {
  const sellerId = ctx.sellerId();
  const q = ctx.query;
  const where = ["p.seller_id = ?"];
  const params: unknown[] = [sellerId];
  if (q.status === "low_stock") {
    where.push("p.status = 'active' AND p.stock <= (SELECT s.low_stock_threshold FROM sellers s WHERE s.id = p.seller_id)");
  } else if (q.status) {
    where.push("p.status = ?");
    params.push(q.status);
  } else {
    where.push("p.status != 'archived'");
  }
  if (q.q.trim()) {
    // SQLite LIKE was case-insensitive for ASCII; ILIKE keeps that behaviour.
    where.push("(p.title ILIKE ? ESCAPE '\\' OR p.sku ILIKE ? ESCAPE '\\' OR p.part_number ILIKE ? ESCAPE '\\')");
    const like = likePattern(q.q.trim());
    params.push(like, like, like);
  }
  const clause = where.join(" AND ");
  const { limit, offset } = paginate(q.page, q.per_page);
  const total = Number(await ctx.db.scalar(`SELECT COUNT(*) FROM products p WHERE ${clause}`, params));
  const rows = await ctx.db.all(
    `SELECT p.id, p.sku, p.title, p.part_number, p.price_paise, p.mrp_paise, p.stock, p.status,
            p.moderation_note, p.sold_count, p.updated_at, p.is_universal, b.name AS brand, c.name AS category,
            (SELECT COUNT(*) FROM product_fitments f WHERE f.product_id = p.id) AS fitment_count,
            (SELECT m.thumb_path FROM media m WHERE m.product_id = p.id ORDER BY m.position, m.id LIMIT 1) AS thumb
     FROM products p JOIN brands b ON b.id = p.brand_id JOIN categories c ON c.id = p.category_id
     WHERE ${clause} ORDER BY p.updated_at DESC, p.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  const counts: Record<string, number> = {};
  for (const r of await ctx.db.all("SELECT status, COUNT(*) AS n FROM products WHERE seller_id = ? GROUP BY status", [
    sellerId,
  ])) {
    counts[r.status] = r.n;
  }
  counts.low_stock = Number(
    await ctx.db.scalar("SELECT COUNT(*) FROM products pr WHERE pr.seller_id = ? AND pr.status = 'active' AND pr.stock <= (SELECT s.low_stock_threshold FROM sellers s WHERE s.id = pr.seller_id)", [
      sellerId,
    ]),
  );
  const items = rows.map(({ thumb, ...rest }) => ({
    ...rest,
    image: mediaUrl(thumb),
    is_universal: Boolean(rest.is_universal),
  }));
  return { items, counts, ...pageMeta(total, q.page, limit) };
});

async function ownProduct(ctx: Ctx, sellerId: number): Promise<number> {
  const productId = pathInt(ctx, "product_id");
  if (!(await ctx.db.scalar("SELECT 1 FROM products WHERE id = ? AND seller_id = ?", [productId, sellerId]))) {
    throw notFound("Listing");
  }
  return productId;
}

api.route("GET", "/api/seller/products/{product_id:int}", { auth: "seller" }, async (ctx) => {
  return listingEditable(ctx.db, await ownProduct(ctx, ctx.sellerId()));
});

api.route(
  "POST",
  "/api/seller/products",
  { auth: "seller", body: ListingIn, rate: "write", status: 201 },
  async (ctx) => {
    const body = ctx.body;
    const sellerId = body.submit ? ctx.approvedSellerId() : ctx.sellerId();
    const [productId, status] = await saveListing(ctx.db, sellerId, toData(body), null, { submit: body.submit });
    if (status === "pending") await listingSubmittedNotice(ctx.db, productId, false);
    await ctx.audit("listing.created", "product", productId, { status });
    return listingEditable(ctx.db, productId);
  },
);

api.route(
  "PUT",
  "/api/seller/products/{product_id:int}",
  { auth: "seller", body: ListingIn, rate: "write" },
  async (ctx) => {
    const body = ctx.body;
    const sellerId = body.submit ? ctx.approvedSellerId() : ctx.sellerId();
    const productId = await ownProduct(ctx, sellerId);
    const before = await ctx.db.scalar<string>("SELECT status FROM products WHERE id = ?", [productId]);
    const [, status] = await saveListing(ctx.db, sellerId, toData(body), productId, { submit: body.submit });
    // Only when it starts waiting: saving a listing that is already in review doesn't alert again.
    if (status === "pending" && before !== "pending") await listingSubmittedNotice(ctx.db, productId, before !== "draft");
    await ctx.audit("listing.updated", "product", productId, { status });
    return listingEditable(ctx.db, productId);
  },
);

const InventoryIn = z.object({
  price_paise: optional(Int.pipe(z.number().gte(100).lte(100_000_000))),
  mrp_paise: optional(Int.pipe(z.number().gte(100).lte(100_000_000))),
  stock: optional(Int.pipe(z.number().gte(0).lte(100_000))),
});

api.route(
  "PATCH",
  "/api/seller/products/{product_id:int}/inventory",
  { auth: "seller", body: InventoryIn, rate: "write" },
  async (ctx) => {
    const sellerId = ctx.sellerId();
    const productId = await ownProduct(ctx, sellerId);
    // Row lock: a concurrent checkout's conditional stock decrement waits for this write (and vice versa).
    const row = await ctx.db.one("SELECT price_paise, mrp_paise, stock FROM products WHERE id = ? FOR UPDATE", [
      productId,
    ]);
    if (!row) throw notFound("Listing");
    const b = ctx.body;
    const price = b.price_paise ?? row.price_paise;
    const mrp = b.mrp_paise ?? row.mrp_paise;
    const stock = b.stock ?? row.stock;
    if (mrp < price) {
      throw new ApiError(422, "validation_error", "MRP can't be lower than your selling price.", {
        fields: { mrp_paise: "MRP can't be lower than your selling price." },
      });
    }
    await ctx.db.execute("UPDATE products SET price_paise = ?, mrp_paise = ?, stock = ?, updated_at = ? WHERE id = ?", [
      price,
      mrp,
      stock,
      utcnow(),
      productId,
    ]);
    await ctx.audit("listing.inventory", "product", productId, { price_paise: price, stock });
    return { id: productId, price_paise: price, mrp_paise: mrp, stock };
  },
);

const PRODUCT_ACTIONS = new Set(["submit", "archive", "restore"]);

api.route("POST", "/api/seller/products/{product_id:int}/{action}", { auth: "seller", rate: "write" }, async (ctx) => {
  const action = String(ctx.path.action);
  if (!PRODUCT_ACTIONS.has(action)) throw notFound();
  const sellerId = action === "submit" ? ctx.approvedSellerId() : ctx.sellerId();
  const productId = await ownProduct(ctx, sellerId);
  const status = await ctx.db.scalar<string>("SELECT status FROM products WHERE id = ? FOR UPDATE", [productId]);
  if (action === "submit") {
    if (status !== "draft" && status !== "rejected") {
      throw conflict("Only drafts and rejected listings can be submitted.", "invalid_state");
    }
    const data = await listingEditable(ctx.db, productId);
    if (!data.is_universal && !data.fitment.length) {
      throw new ApiError(422, "validation_error", "Add at least one vehicle this part fits, or mark it as universal.", {
        fields: { variant_ids: "Add at least one vehicle." },
      });
    }
    if (!data.images.length) {
      throw new ApiError(422, "validation_error", "Add at least one photo before submitting for review.", {
        fields: { image_ids: "Add at least one photo." },
      });
    }
    await setStatus(ctx.db, productId, "pending");
    await listingSubmittedNotice(ctx.db, productId, status === "rejected");
  } else if (action === "archive") {
    if (status === "archived") throw conflict("This listing is already archived.", "invalid_state");
    await setStatus(ctx.db, productId, "archived");
  } else {
    if (status !== "archived") throw conflict("Only archived listings can be restored.", "invalid_state");
    await setStatus(ctx.db, productId, "draft");
  }
  await ctx.audit(`listing.${action}`, "product", productId);
  return listingEditable(ctx.db, productId);
});

api.route("POST", "/api/seller/media", { auth: "seller", upload: "image", rate: "upload", status: 201 }, async (ctx) => {
  const sellerId = ctx.sellerId();
  if (!ctx.upload) throw new Error("upload missing");
  const unattached = Number(
    await ctx.db.scalar("SELECT COUNT(*) FROM media WHERE seller_id = ? AND product_id IS NULL", [sellerId]),
  );
  if (unattached >= 100) {
    throw new ApiError(429, "too_many_uploads", "Attach or remove your recent uploads before adding more.");
  }
  const stored = await storeImage(ctx.upload.data, ctx.settings);
  const mediaId = await ctx.db.insert(
    "INSERT INTO media (seller_id, path, thumb_path, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [sellerId, stored.path, stored.thumbPath, stored.width, stored.height, utcnow()],
  );
  return {
    id: mediaId,
    url: mediaUrl(stored.path),
    thumb: mediaUrl(stored.thumbPath),
    width: stored.width,
    height: stored.height,
  };
});

// ---- bulk photos: file name = SKU ---------------------------------------------------------------------------
// "SKU-BD-0001-1.jpg" -> listing SKU-BD-0001, photo 1 (main). "SKU-BD-0001.jpg" -> that listing, next free
// spot. The page first asks for a preview (nothing uploaded), then, after the seller confirms, uploads
// each listing's files through POST /api/seller/media and attaches them here, one listing at a time.

const MAX_PHOTOS = MAX_LISTING_PHOTOS;

const PhotoMatchIn = z.object({ names: z.array(z.string().min(1).max(200)).min(1).max(500) });

/** "SKU-BD-0001-2.jpg" -> candidates: whole name as SKU, or SKU + photo number 1-5. */
function photoNameParts(name: string): { base: string; split: { sku: string; position: number } | null } {
  const base = name.replace(/\.[A-Za-z0-9]{2,5}$/, "").trim();
  const m = /^(.+?)[-_ ]([1-5])$/.exec(base);
  return { base, split: m ? { sku: m[1]!, position: Number(m[2]) } : null };
}

api.route("POST", "/api/seller/photos/match", { auth: "seller", body: PhotoMatchIn, rate: "write" }, async (ctx) => {
  const sellerId = ctx.sellerId();
  const names = ctx.body.names;
  const parts = names.map(photoNameParts);
  const wanted = [...new Set(parts.flatMap((p) => [p.base, p.split?.sku ?? ""]).filter(Boolean).map((s) => s.toLowerCase()))];
  const rows = await ctx.db.all(
    `SELECT p.id, p.sku, p.title, p.status, (SELECT COUNT(*) FROM media m WHERE m.product_id = p.id) AS photos
     FROM products p WHERE p.seller_id = ? AND lower(p.sku) = ANY(?::text[])`,
    [sellerId, wanted],
  );
  const bySku = new Map(rows.map((r) => [String(r.sku).toLowerCase(), r]));
  const items = names.map((name, i) => {
    const p = parts[i]!;
    // The whole name wins when it is a SKU itself (so a SKU ending in "-2" isn't read as photo 2).
    const exact = bySku.get(p.base.toLowerCase());
    const hit = exact ?? (p.split ? bySku.get(p.split.sku.toLowerCase()) : undefined);
    const position = exact ? null : p.split?.position ?? null;
    if (!hit) return { name, status: "no_match" as const, sku: p.split?.sku ?? p.base };
    if (hit.status === "archived") return { name, status: "archived" as const, sku: hit.sku, product_id: Number(hit.id), title: hit.title };
    return { name, status: "ok" as const, sku: hit.sku, product_id: Number(hit.id), title: hit.title, position, existing_photos: Number(hit.photos), listing_status: hit.status };
  });
  return { items, max_photos: MAX_PHOTOS };
});

const PhotoAttachIn = z.object({
  media_ids: z.array(Int.pipe(z.number().gt(0))).min(1).max(MAX_PHOTOS),
  mode: z.enum(["add", "replace"]).default("add"),
});

api.route(
  "POST",
  "/api/seller/photos/{product_id:int}/attach",
  { auth: "seller", body: PhotoAttachIn, rate: "write" },
  async (ctx) => {
    const sellerId = ctx.sellerId();
    const productId = await ownProduct(ctx, sellerId);
    const status = await ctx.db.scalar<string>("SELECT status FROM products WHERE id = ? FOR UPDATE", [productId]);
    if (status === "archived") throw conflict("Restore this listing before adding photos.", "archived");
    const fresh = [...new Set(ctx.body.media_ids)];
    // Only this seller's own photos that aren't on another listing yet.
    const own = new Set(
      (await ctx.db.all("SELECT id FROM media WHERE seller_id = ? AND product_id IS NULL AND id = ANY(?::bigint[])", [sellerId, fresh])).map(
        (r) => Number(r.id),
      ),
    );
    const usable = fresh.filter((id) => own.has(id));
    if (!usable.length) throw new ApiError(422, "validation_error", "None of these photos can be used. Upload them again.");
    const existing = (await ctx.db.all("SELECT id FROM media WHERE product_id = ? ORDER BY position, id", [productId])).map((r) => Number(r.id));
    const keep = ctx.body.mode === "replace" ? [] : existing;
    const room = Math.max(0, MAX_PHOTOS - keep.length);
    const added = usable.slice(0, room);
    const skipped = usable.length - added.length;
    if (ctx.body.mode === "replace") await ctx.db.execute("UPDATE media SET product_id = NULL WHERE product_id = ?", [productId]);
    for (const [position, mediaId] of [...keep, ...added].entries()) {
      await ctx.db.execute("UPDATE media SET product_id = ?, position = ? WHERE id = ? AND seller_id = ?", [productId, position, mediaId, sellerId]);
    }
    // New photos on a live listing go back to review, like any edit of a reviewed field in the editor.
    let newStatus = status;
    if (added.length && status === "active") {
      await setStatus(ctx.db, productId, "pending");
      await listingSubmittedNotice(ctx.db, productId, true);
      newStatus = "pending";
    }
    await ctx.audit("listing.photos", "product", productId, { added: added.length, mode: ctx.body.mode });
    return { product_id: productId, added: added.length, skipped, photos: keep.length + added.length, status: newStatus };
  },
);

// ---- CSV import -----------------------------------------------------------------------------------------

function csvResponse(name: string, body: string): RawResponse {
  return new RawResponse(body, "text/csv; charset=utf-8", { "content-disposition": `attachment; filename="${name}"` });
}

api.route("GET", "/api/seller/import/template.csv", { auth: "seller" }, async (ctx) => {
  const codes = (
    await ctx.db.all(
      "SELECT v.code FROM variants v JOIN models mo ON mo.id = v.model_id WHERE v.is_active ORDER BY mo.name = 'Swift' DESC, v.id LIMIT 2",
    )
  )
    .map((r) => r.code)
    .join(" ");
  const example = [
    "BP-SWIFT-F-01",
    "Front brake pad set for Maruti Swift / Dzire",
    "brake-pads",
    "bosch",
    "0 986 AB2 145",
    "55810M68K00",
    "new",
    "1249",
    "1650",
    "25",
    "18",
    "8708",
    "6",
    "900",
    "no",
    codes,
    "Low-dust ceramic compound. Includes wear sensor clip.",
  ];
  return csvResponse("partpilot-listing-template.csv", toCsv(COLUMNS, [example]));
});

api.route("GET", "/api/seller/import/reference.csv", { auth: "seller" }, async (ctx) => {
  const rows: unknown[][] = (
    await ctx.db.all(`${VARIANT_SELECT} WHERE v.is_active ORDER BY mk.name, mo.name, v.year_from`)
  )
    .map(variantOut)
    .map((v) => [v.code, v.make, v.model, v.name, v.years, v.fuel_label, v.transmission_label]);
  rows.push([]);
  for (const c of await ctx.db.all("SELECT slug, name FROM categories WHERE is_active ORDER BY slug")) {
    rows.push(["category", c.slug, c.name]);
  }
  for (const b of await ctx.db.all("SELECT slug, name FROM brands WHERE is_active ORDER BY slug")) {
    rows.push(["brand", b.slug, b.name]);
  }
  return csvResponse(
    "partpilot-codes.csv",
    toCsv(["code", "make_or_type", "model_or_name", "variant", "years", "fuel", "transmission"], rows),
  );
});

const ImportQuery = z.object({
  dry_run: QueryBool.default(true),
});

api.route(
  "POST",
  "/api/seller/import",
  { auth: "seller", upload: "csv", query: ImportQuery, rate: "upload" },
  async (ctx) => {
    const sellerId = ctx.sellerId();
    if (!ctx.upload) throw new Error("upload missing");
    const [parsed, errors] = await parseImport(ctx.db, sellerId, ctx.upload.data);
    const summary = {
      rows: parsed.length,
      new: parsed.filter((p) => p[2] === null).length,
      updates: parsed.filter((p) => p[2] !== null).length,
    };
    if (errors.length || ctx.query.dry_run) {
      return { ok: !errors.length, dry_run: true, errors: errors.slice(0, 200), error_count: errors.length, ...summary };
    }
    const result = await applyImport(ctx.db, sellerId, parsed);
    await ctx.audit("listing.imported", "seller", sellerId, result);
    return { ok: true, dry_run: false, errors: [], error_count: 0, ...summary, ...result };
  },
);

// ---- fulfilment ---------------------------------------------------------------------------------------

const SellerOrdersQuery = z.object({
  status: blankEnum(["to_ship", "placed", "packed", "shipped", "delivered", "cancelled", "returns", "return_requested", "returned"]),
  q: z.string().max(2000).default("").transform((s) => s.trim().slice(0, 40)), // longer text is cut, not refused
  page: Int.pipe(z.number().gte(1).lte(1000)).default(1),
  per_page: Int.pipe(z.number().gte(1).lte(100)).default(20),
});

api.route("GET", "/api/seller/orders", { auth: "seller", query: SellerOrdersQuery }, async (ctx) => {
  const sellerId = ctx.sellerId();
  const q = ctx.query;
  const where = ["f.seller_id = ?", "f.status != 'pending_payment'"];
  const params: unknown[] = [sellerId];
  if (q.status === "to_ship") {
    where.push("f.status IN ('placed','packed')");
  } else if (q.status === "returns") {
    where.push("f.status IN ('return_requested','returned')");
  } else if (q.status) {
    where[1] = "f.status = ?";
    params.push(q.status);
  }
  // The search box narrows the tab counts too, so each tab's number matches what it would show.
  const countWhere = ["f.seller_id = ?"];
  const countParams: unknown[] = [sellerId];
  if (q.q.trim()) {
    const like = `%${q.q.trim().replace(/[^A-Za-z0-9-]/g, "")}%`;
    where.push("o.number ILIKE ?");
    params.push(like);
    countWhere.push("o.number ILIKE ?");
    countParams.push(like);
  }
  const clause = where.join(" AND ");
  const { limit, offset } = paginate(q.page, q.per_page);
  const total = Number(
    await ctx.db.scalar(`SELECT COUNT(*) FROM fulfilments f JOIN orders o ON o.id = f.order_id WHERE ${clause}`, params),
  );
  const rows = await ctx.db.all(
    `SELECT f.id, f.status, f.items_paise, f.shipping_paise, f.created_at, f.tracking_number, f.carrier,
            f.commission_paise, f.tcs_paise, f.refund_paise, f.payout_id, f.payout_hold_note, f.delivered_at,
            o.number, o.ship_city, o.ship_state, o.payment_method,
            (SELECT SUM(quantity) FROM order_items WHERE fulfilment_id = f.id) AS units,
            (SELECT title FROM order_items WHERE fulfilment_id = f.id ORDER BY id LIMIT 1) AS first_item
     FROM fulfilments f JOIN orders o ON o.id = f.order_id WHERE ${clause}
     ORDER BY f.created_at DESC, f.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  const counts: Record<string, number> = {};
  for (const r of await ctx.db.all(
    `SELECT f.status, COUNT(*) AS n FROM fulfilments f JOIN orders o ON o.id = f.order_id
     WHERE ${countWhere.join(" AND ")} GROUP BY f.status`,
    countParams,
  )) {
    counts[r.status] = r.n;
  }
  // Tabs: To ship + Shipped + Delivered + Returns + Cancelled = All (unpaid online orders are never shown).
  counts.to_ship = (counts.placed ?? 0) + (counts.packed ?? 0);
  counts.returns = (counts.return_requested ?? 0) + (counts.returned ?? 0);
  counts.all = Object.entries(counts)
    .filter(([s]) => ["placed", "packed", "shipped", "delivered", "cancelled", "return_requested", "returned"].includes(s))
    .reduce((sum, [, n]) => sum + Number(n), 0);
  const days = (await getSettings(ctx.db, ctx.settings)).return_window_days;
  return {
    items: rows.map((r) => ({
      ...r,
      status_label: STATUS_LABEL[r.status],
      net_paise: fulfilmentNet(r),
      ...payoutState(r, days),
    })),
    counts,
    ...pageMeta(total, q.page, limit),
  };
});

/** What the seller receives for one fulfilment; the same rule as the order page's "Your earnings" card. */
function fulfilmentNet(f: Row): number {
  if (f.status === "cancelled" || f.status === "returned") return 0;
  return Number(f.items_paise) + Number(f.shipping_paise) - Number(f.commission_paise) - Number(f.tcs_paise);
}

/** Payout state of a delivered fulfilment: paid, in the return window, on hold, or due. Null otherwise. */
function payoutState(f: Row, days: number): { payout_state: string | null; payable_at: string | null } {
  if (f.status !== "delivered" || !f.delivered_at) return { payout_state: null, payable_at: null };
  const payableMs = new Date(f.delivered_at).getTime() + days * DAY;
  const payable_at = new Date(payableMs).toISOString();
  if (f.payout_id !== null && f.payout_id !== undefined) return { payout_state: "paid", payable_at };
  // Same whole-second cut-off as payoutLines.
  if (new Date(f.delivered_at).getTime() > Math.floor((Date.now() - days * DAY) / 1000) * 1000) {
    return { payout_state: "in_window", payable_at };
  }
  if (f.payout_hold_note !== null && f.payout_hold_note !== undefined) return { payout_state: "on_hold", payable_at };
  return { payout_state: "due", payable_at };
}

async function ownFulfilment(ctx: Ctx, sellerId: number, opts: { lock?: boolean } = {}): Promise<Row> {
  const f = await ctx.db.one(
    `SELECT * FROM fulfilments WHERE id = ? AND seller_id = ?${opts.lock ? " FOR UPDATE" : ""}`,
    [pathInt(ctx, "fulfilment_id"), sellerId],
  );
  if (!f || f.status === "pending_payment") throw notFound("Order");
  return f;
}

// action -> fulfilment states it is offered from
const SELLER_ACTIONS: Record<string, Set<string>> = {
  pack: new Set(["placed"]),
  ship: new Set(["packed"]),
  // Shiprocket: book the courier, cancel a booking before pickup, fetch the label again, and (in
  // practice mode only) move a practice shipment along. Offered only when they apply; see shippingActions.
  ship_shiprocket: new Set(["packed"]),
  cancel_booking: new Set(["shipped"]),
  refresh_label: new Set(["shipped"]),
  practice_update: new Set(["shipped"]),
  deliver: new Set(["shipped"]),
  cancel: new Set(["placed", "packed"]),
  accept_return: new Set(["return_requested"]),
  reject_return: new Set(["return_requested"]),
  // Return pickup through Shiprocket, and (practice mode only) moving a practice return along.
  book_return_pickup: new Set(["return_requested"]),
  practice_return_update: new Set(["return_requested"]),
};

export async function sellerFulfilmentDetail(ctx: Ctx, f: Row) {
  const order = await ctx.db.one("SELECT * FROM orders WHERE id = ?", [f.order_id]);
  const seller = await ctx.db.one(
    "SELECT display_name, business_name, gstin, address_line, city, state, pincode, phone FROM sellers WHERE id = ?",
    [f.seller_id],
  );
  if (!order || !seller) throw new Error("order or seller missing");
  f.seller_name = seller.display_name;
  const days = (await getSettings(ctx.db, ctx.settings)).return_window_days;
  const out = await fulfilmentOut(ctx.db, f, { returnDays: days, perspective: "seller" });
  const paidIn = f.payout_id
    ? await ctx.db.one("SELECT reference, created_at FROM payouts WHERE id = ?", [f.payout_id])
    : null;
  return {
    ...out,
    order: {
      id: order.id,
      number: order.number,
      created_at: order.created_at,
      payment_method: order.payment_method,
      payment_status: order.payment_status,
      vehicle_label: order.vehicle_label,
      // A mechanic's order: sold at the tier's trade price, with the tier's commission.
      mechanic_tier: order.mechanic_tier ?? null,
    },
    ship_to: {
      full_name: order.ship_name,
      phone: order.ship_phone,
      line1: order.ship_line1,
      line2: order.ship_line2,
      landmark: order.ship_landmark,
      city: order.ship_city,
      state: order.ship_state,
      pincode: order.ship_pincode,
    },
    ship_from: seller,
    commission_paise: f.commission_paise,
    commission_bps: f.commission_bps,
    tcs_paise: f.tcs_paise,
    net_paise: f.items_paise + f.shipping_paise - f.commission_paise - f.tcs_paise,
    cod_amount_paise: order.payment_method === "cod" ? f.items_paise + f.shipping_paise : 0,
    return_window_days: days,
    payout: {
      ...payoutState(f, days),
      reference: paidIn?.reference ?? null,
      paid_at: paidIn?.created_at ?? null,
      hold_note: f.payout_hold_note ?? null,
    },
    shipping: shippingOut(ctx, f),
    actions: Object.entries(SELLER_ACTIONS)
      .filter(([a, allowed]) => allowed.has(f.status) && shippingActionOffered(ctx, f, a))
      .map(([a]) => a),
  };
}

/** Shiprocket mode on this server: "live", "practice", or null when it isn't available. */
function shiprocketMode(ctx: Ctx): "live" | "practice" | null {
  return shippingGateway(isProduction(ctx.settings))?.mode ?? null;
}

/** Whether a Shiprocket-only action applies to this fulfilment (other actions always pass). */
function shippingActionOffered(ctx: Ctx, f: Row, action: string): boolean {
  const mode = shiprocketMode(ctx);
  const booked = f.shipping_provider === "shiprocket";
  switch (action) {
    case "ship_shiprocket":
      return mode !== null;
    case "cancel_booking":
      return mode !== null && booked && ["booked", "other"].includes(courierStage(String(f.courier_status ?? "")));
    case "refresh_label":
      return mode === "live" && booked && !f.label_url;
    case "practice_update":
      return mode === "practice" && booked && String(f.tracking_number ?? "").startsWith("PRACTICE");
    case "book_return_pickup":
      return mode !== null && !f.return_awb;
    case "practice_return_update":
      return mode === "practice" && String(f.return_awb ?? "").startsWith("PRACTICE") && !f.return_received_at;
    default:
      return true;
  }
}

function shippingOut(ctx: Ctx, f: Row) {
  return {
    provider: f.shipping_provider ?? "manual",
    shiprocket_mode: shiprocketMode(ctx),
    label_url: f.label_url ?? null,
    courier_status: courierStatusLabel(f.courier_status ?? null),
    courier_status_at: f.courier_status_at ?? null,
    practice: String(f.tracking_number ?? "").startsWith("PRACTICE"),
    return_pickup: returnPickupOut(f),
  };
}


api.route("GET", "/api/seller/orders/{fulfilment_id:int}", { auth: "seller" }, async (ctx) => {
  return sellerFulfilmentDetail(ctx, await ownFulfilment(ctx, ctx.sellerId()));
});

api.route("GET", "/api/seller/orders/{fulfilment_id:int}/invoice.pdf", { auth: "seller" }, async (ctx) => {
  return invoiceResponse(ctx, await ownFulfilment(ctx, ctx.sellerId()));
});

export const FulfilmentActionIn = z.object({
  carrier: optional(Text(2, 60)),
  tracking_number: optional(pattern(/^[A-Za-z0-9-]{6,40}$/, "^[A-Za-z0-9-]{6,40}$")),
  reason: optional(LongText(0, 500)),
  // practice_update: the courier status to pretend Shiprocket sent.
  // practice_return_update: the same for a practice return parcel.
  courier_status: optional(z.enum(["OUT FOR PICKUP", "PICKED UP", "IN TRANSIT", "OUT FOR DELIVERY", "DELIVERED", "UNDELIVERED", "PICKUP FAILED", "RTO INITIATED"])),
});
export type FulfilmentActionInT = z.output<typeof FulfilmentActionIn>;

api.route(
  "POST",
  "/api/seller/orders/{fulfilment_id:int}/{action}",
  { auth: "seller", body: FulfilmentActionIn, rate: "write" },
  async (ctx) => {
    const action = String(ctx.path.action);
    if (!(action in SELLER_ACTIONS)) throw notFound();
    const sellerId = ctx.approvedSellerId();
    const f = await ownFulfilment(ctx, sellerId, { lock: true });
    if (!shippingActionOffered(ctx, f, action)) {
      throw conflict("That isn't available for this order.", "action_unavailable");
    }
    const user = ctx.requireUser();
    await applyFulfilmentAction(ctx, f, action, "seller", user.id, ctx.body);
    await ctx.audit(`fulfilment.${action}`, "fulfilment", f.id);
    const fresh = await ctx.db.one("SELECT * FROM fulfilments WHERE id = ?", [f.id]);
    if (!fresh) throw new Error("fulfilment missing");
    return sellerFulfilmentDetail(ctx, fresh);
  },
);

type Actor = Parameters<typeof transition>[3];

export async function applyFulfilmentAction(
  ctx: Ctx,
  f: Row,
  action: string,
  actor: Actor,
  actorUserId: number,
  body: FulfilmentActionInT,
): Promise<void> {
  const now = utcnow();
  const stateAction: Record<string, string> = {
    cancel: "cancel_seller", ship_shiprocket: "ship", cancel_booking: "unship", refresh_label: "unship", practice_update: "unship",
    book_return_pickup: "accept_return", practice_return_update: "accept_return",
  };
  ensureCan(f, stateAction[action] ?? action);
  if (action === "pack") {
    await transition(ctx.db, f, "pack", actor, actorUserId);
  } else if (action === "ship") {
    if (f.shipping_provider === "shiprocket" && f.tracking_number) {
      throw conflict("This order already has a Shiprocket booking. Finish shipping it with Shiprocket.", "already_booked");
    }
    if (!body.carrier || !body.tracking_number) {
      const fields: Record<string, string> = {};
      if (!body.carrier) fields.carrier = "Required.";
      if (!body.tracking_number) fields.tracking_number = "Required.";
      throw new ApiError(422, "validation_error", "Enter the courier and tracking number.", { fields });
    }
    await transition(ctx.db, f, "ship", actor, actorUserId, `${body.carrier} · ${body.tracking_number}`, {
      shipping_provider: "manual",
      carrier: body.carrier,
      tracking_number: body.tracking_number.toUpperCase(),
      shipped_at: now,
    });
  } else if (action === "deliver") {
    await deliverFulfilment(ctx.db, f, actor, actorUserId);
  } else if (action === "ship_shiprocket" || action === "cancel_booking" || action === "refresh_label" || action === "practice_update") {
    const gateway = shippingGateway(isProduction(ctx.settings));
    if (!gateway) throw new ApiError(503, "shiprocket_unavailable", "Shiprocket isn't set up on this server.");
    if (action === "ship_shiprocket") await shipWithShiprocket(ctx.db, gateway, f, actor, actorUserId);
    else if (action === "cancel_booking") await cancelShiprocket(ctx.db, gateway, f, actor, actorUserId);
    else if (action === "refresh_label") {
      const label = await gateway.label(String(f.sr_shipment_id));
      if (!label) throw new ApiError(502, "shiprocket_error", "Shiprocket hasn't made the label yet. Try again in a minute.");
      await ctx.db.execute("UPDATE fulfilments SET label_url = ? WHERE id = ?", [label, f.id]);
    } else {
      if (!body.courier_status) throw new ApiError(422, "validation_error", "Choose a courier status.", { fields: { courier_status: "Required." } });
      await applyCourierUpdate(ctx.db, f, body.courier_status, "practice");
    }
  } else if (action === "book_return_pickup" || action === "practice_return_update") {
    const gateway = shippingGateway(isProduction(ctx.settings));
    if (!gateway) throw new ApiError(503, "shiprocket_unavailable", "Shiprocket isn't set up on this server.");
    if (action === "book_return_pickup") await bookReturnPickup(ctx.db, gateway, f, actorUserId);
    else {
      if (!f.return_awb) throw conflict("No return pickup is booked for this shipment.", "no_return_pickup");
      if (!body.courier_status) throw new ApiError(422, "validation_error", "Choose a courier status.", { fields: { courier_status: "Required." } });
      await applyReturnCourierUpdate(ctx.db, f, body.courier_status, "practice");
    }
  } else if (action === "cancel") {
    if (!body.reason || body.reason.length < 3) {
      throw new ApiError(422, "validation_error", "Tell the buyer why the order is cancelled.", {
        fields: { reason: "Add a short reason." },
      });
    }
    await transition(ctx.db, f, "cancel_seller", actor, actorUserId, body.reason, { cancel_reason: body.reason });
    await restock(ctx.db, f.id);
    await refundFulfilment(ctx.db, f);
  } else if (action === "accept_return") {
    await transition(ctx.db, f, "accept_return", actor, actorUserId, body.reason || "Return accepted");
    await restock(ctx.db, f.id);
    await refundFulfilment(ctx.db, f);
  } else if (action === "reject_return") {
    if (!body.reason || body.reason.length < 3) {
      throw new ApiError(422, "validation_error", "Explain why the return is declined.", {
        fields: { reason: "Add a short reason." },
      });
    }
    await transition(ctx.db, f, "reject_return", actor, actorUserId, body.reason);
  }
}

// ---- payouts --------------------------------------------------------------------------------------------

export async function payoutLines(ctx: Ctx, sellerId: number) {
  const days = (await getSettings(ctx.db, ctx.settings)).return_window_days;
  const cutoff = Date.now() - days * DAY;
  const rows = await ctx.db.all(
    `SELECT f.id, f.items_paise, f.shipping_paise, f.commission_paise, f.tcs_paise, f.delivered_at,
            f.invoice_number, f.payout_hold_note, o.number, o.mechanic_tier
     FROM fulfilments f JOIN orders o ON o.id = f.order_id
     WHERE f.seller_id = ? AND f.status = 'delivered' AND f.payout_id IS NULL ORDER BY f.delivered_at`,
    [sellerId],
  );
  const eligible: Row[] = [];
  const holding: Row[] = [];
  const onHold: Row[] = [];
  for (const r of rows) {
    r.net_paise = r.items_paise + r.shipping_paise - r.commission_paise - r.tcs_paise;
    r.payable_at = new Date(new Date(r.delivered_at).getTime() + days * DAY).toISOString();
    // Whole seconds, like the Python ISO-string comparison.
    const deliveredMs = new Date(r.delivered_at).getTime();
    if (deliveredMs > Math.floor(cutoff / 1000) * 1000) holding.push(r);
    // Past the return window but kept back by an admin until a problem with this invoice is sorted out.
    else if (r.payout_hold_note !== null && r.payout_hold_note !== undefined) onHold.push(r);
    else eligible.push(r);
  }
  return { eligible, holding, on_hold: onHold, return_window_days: days };
}

api.route("GET", "/api/seller/payouts", { auth: "seller" }, async (ctx) => {
  const sellerId = ctx.sellerId();
  const lines = await payoutLines(ctx, sellerId);
  const history = await ctx.db.all("SELECT * FROM payouts WHERE seller_id = ? ORDER BY id DESC LIMIT 50", [sellerId]);
  const inTransit = await ctx.db.one(
    `SELECT COALESCE(SUM(items_paise + shipping_paise - commission_paise - tcs_paise), 0) AS net, COUNT(*) AS n
     FROM fulfilments WHERE seller_id = ? AND status IN ('placed','packed','shipped')`,
    [sellerId],
  );
  // Lifetime totals over every payout (history above is only the latest 50).
  const totals = await ctx.db.one(
    `SELECT COUNT(*) AS n, COALESCE(SUM(gross_paise), 0) AS gross, COALESCE(SUM(commission_paise), 0) AS commission,
            COALESCE(SUM(tcs_paise), 0) AS tcs, COALESCE(SUM(refund_paise), 0) AS refund, COALESCE(SUM(net_paise), 0) AS net,
            COALESCE(SUM(deposit_paise), 0) AS deposit
     FROM payouts WHERE seller_id = ?`,
    [sellerId],
  );
  // The orders each listed settlement covered.
  const covered = history.length
    ? await ctx.db.all(
        `SELECT f.payout_id, f.id, f.invoice_number, f.delivered_at, o.number,
                f.items_paise + f.shipping_paise AS gross_paise, f.commission_paise, f.tcs_paise,
                f.items_paise + f.shipping_paise - f.commission_paise - f.tcs_paise AS net_paise
         FROM fulfilments f JOIN orders o ON o.id = f.order_id
         WHERE f.seller_id = ? AND f.payout_id = ANY(?::bigint[]) ORDER BY f.delivered_at, f.id`,
        [sellerId, history.map((p) => Number(p.id))],
      )
    : [];
  const byPayout = new Map<number, Row[]>();
  for (const c of covered) {
    const key = Number(c.payout_id);
    const { payout_id: _omit, ...rest } = c;
    byPayout.set(key, [...(byPayout.get(key) ?? []), rest]);
  }
  const sum = (rows: Row[]) => rows.reduce((s, r) => s + Number(r.net_paise), 0);
  return {
    eligible_paise: sum(lines.eligible),
    holding_paise: sum(lines.holding),
    on_hold_paise: sum(lines.on_hold),
    // Security deposit kept from payouts (warranty refunds come out of it).
    deposit: await depositOut(ctx.db, ctx.settings, sellerId),
    in_transit_paise: inTransit ? inTransit.net : 0,
    in_transit_count: inTransit ? Number(inTransit.n) : 0,
    paid_paise: Number(totals?.net ?? 0),
    paid_count: Number(totals?.n ?? 0),
    lifetime: {
      gross_paise: Number(totals?.gross ?? 0),
      commission_paise: Number(totals?.commission ?? 0),
      tcs_paise: Number(totals?.tcs ?? 0),
      refund_paise: Number(totals?.refund ?? 0),
      deposit_paise: Number(totals?.deposit ?? 0),
      net_paise: Number(totals?.net ?? 0),
    },
    ...lines,
    history: history.map((p) => ({ ...p, orders: byPayout.get(Number(p.id)) ?? [] })),
  };
});
