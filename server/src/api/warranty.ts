// Warranty claims API: buyers file and follow claims, sellers answer them, admins decide escalations.
// The rules and state changes live in services/warranty.ts.

import { z } from "zod";
import type { Db, Row } from "../db.js";
import { DAY, utcnow } from "../db.js";
import { ApiError, type Ctx, api, conflict, notFound, pageMeta, paginate, pathInt } from "../http.js";
import { mediaUrl } from "../services/catalog.js";
import { storeImage } from "../services/media.js";
import { notify } from "../services/notify.js";
import {
  ACTIVE_CLAIM, ESCALATE_DAYS, claimOut, claimRef, decideClaim, holdPayout, loadClaim, warrantyUntil,
} from "../services/warranty.js";
import { Int, LongText, Text, optional } from "../util.js";

const MAX_PHOTOS = 5;

// ---- buyer ------------------------------------------------------------------------------------------------

/** Photo of the faulty part, uploaded before the claim is filed. */
api.route("POST", "/api/warranty/photos", { auth: "user", upload: "image", rate: "upload", status: 201 }, async (ctx) => {
  const user = ctx.requireUser();
  if (!ctx.upload) throw new Error("upload missing");
  const loose = Number(await ctx.db.scalar("SELECT COUNT(*) FROM warranty_photos WHERE buyer_id = ? AND claim_id IS NULL", [user.id]));
  if (loose >= 30) throw new ApiError(429, "too_many_uploads", "Too many photos waiting. File your claim or try again later.");
  const stored = await storeImage(ctx.upload.data, ctx.settings, "warranty");
  const id = await ctx.db.insert(
    "INSERT INTO warranty_photos (buyer_id, path, thumb_path, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    [user.id, stored.path, stored.thumbPath, stored.width, stored.height, utcnow()],
  );
  return { id, url: mediaUrl(stored.path), thumb: mediaUrl(stored.thumbPath) };
});

const ClaimIn = z.object({
  problem: LongText(15, 1000),
  quantity: Int.pipe(z.number().min(1).max(999)).default(1),
  photo_ids: z.array(Int.pipe(z.number().gt(0))).min(1, "Add at least one photo of the part.").max(MAX_PHOTOS),
});

api.route(
  "POST",
  "/api/orders/{order_id:int}/items/{item_id:int}/warranty",
  { auth: "user", body: ClaimIn, rate: "write", status: 201 },
  async (ctx) => {
    const user = ctx.requireUser();
    const line = await ctx.db.one(
      `SELECT i.id, i.title, i.quantity, i.warranty_months, f.id AS fulfilment_id, f.status, f.delivered_at, f.seller_id,
              o.id AS order_id, o.number, s.user_id AS seller_user_id
       FROM order_items i JOIN fulfilments f ON f.id = i.fulfilment_id JOIN orders o ON o.id = f.order_id
       JOIN sellers s ON s.id = f.seller_id
       WHERE i.id = ? AND o.id = ? AND o.buyer_id = ? FOR UPDATE OF f`,
      [pathInt(ctx, "item_id"), pathInt(ctx, "order_id"), user.id],
    );
    if (!line) throw notFound("Order item");
    if (line.status !== "delivered") throw conflict("A warranty claim can be filed once the part is delivered.", "not_delivered");
    const until = warrantyUntil(line.delivered_at, Number(line.warranty_months));
    if (!until) throw conflict("This part was sold without a warranty.", "no_warranty");
    if (until.getTime() < Date.now()) throw conflict(`The warranty ended on ${until.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.`, "warranty_expired");
    if (ctx.body.quantity > Number(line.quantity)) {
      throw new ApiError(422, "validation_error", `You bought ${line.quantity}.`, { fields: { quantity: `At most ${line.quantity}.` } });
    }
    const active = await ctx.db.scalar(
      `SELECT id FROM warranty_claims WHERE order_item_id = ? AND status IN (${ACTIVE_CLAIM.map((s) => `'${s}'`).join(",")})`,
      [line.id],
    );
    if (active) throw conflict(`There's already a claim in progress for this part (${claimRef(active)}).`, "claim_exists");
    const ids = [...new Set(ctx.body.photo_ids)];
    const photos = await ctx.db.all(
      `SELECT id FROM warranty_photos WHERE buyer_id = ? AND claim_id IS NULL AND id IN (${ids.map(() => "?").join(",")})`,
      [user.id, ...ids],
    );
    if (photos.length !== ids.length) throw conflict("Some photos are no longer available. Add them again.", "stale_photos");

    const now = utcnow();
    const claimId = await ctx.db.insert(
      `INSERT INTO warranty_claims (order_id, fulfilment_id, order_item_id, buyer_id, seller_id, quantity, problem, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [line.order_id, line.fulfilment_id, line.id, user.id, line.seller_id, ctx.body.quantity, ctx.body.problem, now, now],
    );
    for (const [position, id] of ids.entries()) {
      await ctx.db.execute("UPDATE warranty_photos SET claim_id = ?, position = ? WHERE id = ?", [claimId, position, id]);
    }
    await holdPayout(ctx.db, Number(line.fulfilment_id), claimId);
    await notify(ctx.db, Number(line.seller_user_id), {
      kind: "seller_warranty_claim",
      title: `Warranty claim · ${claimRef(claimId)}`,
      body: `A buyer reports a problem with ${line.title} (order ${line.number}). Check the photos and replace, refund or decline it.`,
      link: `/seller/warranty/${claimId}`,
    });
    await ctx.audit("warranty.claimed", "warranty_claim", claimId, { order: line.number, item: line.id });
    return claimOut(ctx.db, (await loadClaim(ctx.db, claimId))!, "buyer");
  },
);

const ListQuery = z.object({
  status: z.enum(["active", "done", "all"]).default("all"),
  page: Int.pipe(z.number().min(1).max(1000)).default(1),
  per_page: Int.pipe(z.number().min(1).max(50)).default(20),
});

const statusWhere = (status: string) =>
  status === "active" ? `c.status IN (${ACTIVE_CLAIM.map((s) => `'${s}'`).join(",")})`
  : status === "done" ? `c.status NOT IN (${ACTIVE_CLAIM.map((s) => `'${s}'`).join(",")})`
  : "TRUE";

async function listClaims(db: Db, q: { status: string; page: number; per_page: number }, where: string, params: unknown[], perspective: "buyer" | "seller" | "admin") {
  const { limit, offset } = paginate(q.page, q.per_page);
  const filter = `${where} AND ${statusWhere(q.status)}`;
  const total = Number(await db.scalar(`SELECT COUNT(*) FROM warranty_claims c WHERE ${filter}`, params));
  const rows = await db.all(
    `SELECT c.id FROM warranty_claims c WHERE ${filter}
     ORDER BY (c.status IN ('open','escalated')) DESC, c.updated_at DESC LIMIT ${limit} OFFSET ${offset}`,
    params,
  );
  const items: Record<string, unknown>[] = [];
  for (const r of rows) items.push(await claimOut(db, (await loadClaim(db, Number(r.id)))!, perspective));
  const counts = await db.one(
    `SELECT COUNT(*) FILTER (WHERE ${statusWhere("active")}) AS active, COUNT(*) FILTER (WHERE c.status = 'open') AS open,
            COUNT(*) FILTER (WHERE c.status = 'escalated') AS escalated
     FROM warranty_claims c WHERE ${where}`,
    params,
  );
  return { items, counts: { active: Number(counts?.active ?? 0), open: Number(counts?.open ?? 0), escalated: Number(counts?.escalated ?? 0) }, ...pageMeta(total, q.page, limit) };
}

api.route("GET", "/api/warranty", { auth: "user", query: ListQuery }, async (ctx) =>
  listClaims(ctx.db, ctx.query, "c.buyer_id = ?", [ctx.requireUser().id], "buyer"),
);

async function buyerClaim(ctx: Ctx, lock = false): Promise<Row> {
  const c = await loadClaim(ctx.db, pathInt(ctx, "claim_id"), { lock });
  if (!c || Number(c.buyer_id) !== ctx.requireUser().id) throw notFound("Warranty claim");
  return c;
}

api.route("GET", "/api/warranty/{claim_id:int}", { auth: "user" }, async (ctx) => claimOut(ctx.db, await buyerClaim(ctx), "buyer"));

const EscalateIn = z.object({ reason: LongText(15, 1000) });

api.route("POST", "/api/warranty/{claim_id:int}/escalate", { auth: "user", body: EscalateIn, rate: "write" }, async (ctx) => {
  const c = await buyerClaim(ctx, true);
  if (c.status !== "declined") throw conflict("Only a declined claim can be sent to Partzit support.", "invalid_state");
  if (Date.now() - new Date(c.responded_at ?? c.updated_at).getTime() > ESCALATE_DAYS * DAY) {
    throw conflict(`Claims can be sent to Partzit support within ${ESCALATE_DAYS} days of the decline.`, "escalation_closed");
  }
  const now = utcnow();
  await ctx.db.execute(
    "UPDATE warranty_claims SET status = 'escalated', escalation_reason = ?, resolved_at = NULL, updated_at = ? WHERE id = ?",
    [ctx.body.reason, now, c.id],
  );
  await holdPayout(ctx.db, Number(c.fulfilment_id), Number(c.id));
  const ref = claimRef(c.id);
  for (const a of await ctx.db.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id")) {
    await notify(ctx.db, Number(a.id), {
      kind: "admin_warranty_escalated",
      title: `Warranty claim for review · ${ref}`,
      body: `The buyer disagrees with ${c.seller_name}'s decline for ${c.title} (order ${c.order_number}). Decide: replace, refund or close.`,
      link: `/admin/warranty/${c.id}`,
    });
  }
  await notify(ctx.db, Number(c.seller_user_id), {
    kind: "seller_warranty_update",
    title: `Claim sent to Partzit support · ${ref}`,
    body: `The buyer asked Partzit support to review your decline for ${c.title}. Support will decide and let you know.`,
    link: `/seller/warranty/${c.id}`,
  });
  await ctx.audit("warranty.escalated", "warranty_claim", c.id);
  return claimOut(ctx.db, (await loadClaim(ctx.db, Number(c.id)))!, "buyer");
});

// ---- seller -----------------------------------------------------------------------------------------------

api.route("GET", "/api/seller/warranty", { auth: "seller", query: ListQuery }, async (ctx) =>
  listClaims(ctx.db, ctx.query, "c.seller_id = ?", [ctx.sellerId()], "seller"),
);

async function sellerClaim(ctx: Ctx, lock = false): Promise<Row> {
  const c = await loadClaim(ctx.db, pathInt(ctx, "claim_id"), { lock });
  if (!c || Number(c.seller_id) !== ctx.sellerId()) throw notFound("Warranty claim");
  return c;
}

api.route("GET", "/api/seller/warranty/{claim_id:int}", { auth: "seller" }, async (ctx) => claimOut(ctx.db, await sellerClaim(ctx), "seller"));

const DecisionIn = z.object({
  note: optional(LongText(0, 1000)),
  refund_reference: optional(Text(1, 80)),
  carrier: optional(Text(2, 40)),
  tracking_number: optional(Text(1, 40)),
});

const ACTIONS = new Set(["replace", "refund", "decline", "ship_replacement"]);

api.route("POST", "/api/seller/warranty/{claim_id:int}/{action}", { auth: "seller", body: DecisionIn, rate: "write" }, async (ctx) => {
  const action = String(ctx.path.action);
  if (!ACTIONS.has(action)) throw notFound();
  ctx.approvedSellerId();
  const c = await sellerClaim(ctx, true);
  await decideClaim(ctx.db, c, action, "seller", ctx.requireUser().id, ctx.body);
  await ctx.audit(`warranty.seller_${action}`, "warranty_claim", c.id);
  return claimOut(ctx.db, (await loadClaim(ctx.db, Number(c.id)))!, "seller");
});

// ---- admin ------------------------------------------------------------------------------------------------

const AdminListQuery = ListQuery.extend({ status: z.enum(["active", "escalated", "open", "done", "all"]).default("active") });

api.route("GET", "/api/admin/warranty", { auth: "admin", query: AdminListQuery }, async (ctx) => {
  const s = ctx.query.status;
  if (s === "escalated" || s === "open") return listClaims(ctx.db, { ...ctx.query, status: "all" }, "c.status = ?", [s], "admin");
  return listClaims(ctx.db, ctx.query, "TRUE", [], "admin");
});

api.route("GET", "/api/admin/warranty/{claim_id:int}", { auth: "admin" }, async (ctx) => {
  const c = await loadClaim(ctx.db, pathInt(ctx, "claim_id"));
  if (!c) throw notFound("Warranty claim");
  return claimOut(ctx.db, c, "admin");
});

api.route("POST", "/api/admin/warranty/{claim_id:int}/{action}", { auth: "admin", body: DecisionIn, rate: "write" }, async (ctx) => {
  const action = String(ctx.path.action);
  if (!ACTIONS.has(action)) throw notFound();
  const c = await loadClaim(ctx.db, pathInt(ctx, "claim_id"), { lock: true });
  if (!c) throw notFound("Warranty claim");
  await decideClaim(ctx.db, c, action, "admin", ctx.requireUser().id, ctx.body);
  await ctx.audit(`warranty.admin_${action}`, "warranty_claim", c.id);
  return claimOut(ctx.db, (await loadClaim(ctx.db, Number(c.id)))!, "admin");
});
