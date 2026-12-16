// Offer popup: up to three offers an admin writes (Admin -> Offer popup). Shoppers see them once
// when they open the store, in one popup that slides from offer to offer. Stored as JSON in the
// settings table under "offer_popup". Every save raises "version", so a shopper who closed the old
// popup sees the edited one once again.
import { z } from "zod";
import type { Db } from "../db.js";
import { type Ctx, api, badRequest, pathInt } from "../http.js";
import { mediaUrl } from "../services/catalog.js";
import { storeImage } from "../services/media.js";
import { LongText, Text, optional } from "../util.js";

const KEY = "offer_popup";
export const OFFER_SLOTS = 3;

export interface Offer {
  title: string;
  message: string;
  button_text: string | null;
  button_link: string | null;
  image_path: string | null;
}

export interface OfferPopup {
  enabled: boolean;
  starts_on: string | null; // YYYY-MM-DD, India time, inclusive
  ends_on: string | null;
  offers: Offer[]; // always OFFER_SLOTS long; an offer without a title is not shown
  version: number;
}

const EMPTY_OFFER: Offer = { title: "", message: "", button_text: null, button_link: null, image_path: null };

function emptyPopup(): OfferPopup {
  return { enabled: false, starts_on: null, ends_on: null, offers: Array.from({ length: OFFER_SLOTS }, () => ({ ...EMPTY_OFFER })), version: 0 };
}

/** Reads the stored JSON, including the older one-offer shape (title, message, ... at the top level). */
export function parsePopup(raw: string | null): OfferPopup {
  const p = emptyPopup();
  if (!raw) return p;
  let v: Record<string, unknown>;
  try { v = JSON.parse(raw) as Record<string, unknown>; } catch { return p; }
  p.enabled = v.enabled === true;
  p.starts_on = typeof v.starts_on === "string" ? v.starts_on : null;
  p.ends_on = typeof v.ends_on === "string" ? v.ends_on : null;
  p.version = Number(v.version) || 0;
  const list: unknown[] = Array.isArray(v.offers) ? v.offers : [v];
  list.slice(0, OFFER_SLOTS).forEach((o, i) => {
    const x = (o ?? {}) as Record<string, unknown>;
    p.offers[i] = {
      title: typeof x.title === "string" ? x.title : "",
      message: typeof x.message === "string" ? x.message : "",
      button_text: typeof x.button_text === "string" ? x.button_text : null,
      button_link: typeof x.button_link === "string" ? x.button_link : null,
      image_path: typeof x.image_path === "string" ? x.image_path : null,
    };
  });
  return p;
}

async function load(db: Db): Promise<OfferPopup> {
  const row = await db.one("SELECT value FROM settings WHERE key = ?", [KEY]);
  return parsePopup(row ? String(row.value) : null);
}

async function save(db: Db, popup: OfferPopup): Promise<void> {
  await db.execute(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    [KEY, JSON.stringify(popup)],
  );
}

/** Today's date in India (YYYY-MM-DD). */
export function todayIndia(now = Date.now()): string {
  return new Date(now + 330 * 60_000).toISOString().slice(0, 10);
}

/** Whether an offer has something to show: a title plus a message or a picture. A title alone is
 *  only a heading, so it would open an empty popup. */
export function offerReady(o: Pick<Offer, "title" | "message" | "image_path">): boolean {
  return o.title.trim() !== "" && (o.message.trim() !== "" || !!o.image_path);
}

/** The offers shoppers see, in order. */
export function readyOffers(p: OfferPopup): Offer[] {
  return p.offers.filter(offerReady);
}

/** Whether shoppers should see the popup today. */
export function popupLive(p: OfferPopup, today = todayIndia()): boolean {
  if (!p.enabled || readyOffers(p).length === 0) return false;
  if (p.starts_on && today < p.starts_on) return false;
  if (p.ends_on && today > p.ends_on) return false;
  return true;
}

function offerOut({ image_path, ...rest }: Offer) {
  return { ...rest, image: mediaUrl(image_path) };
}

function out(p: OfferPopup) {
  return { enabled: p.enabled, starts_on: p.starts_on, ends_on: p.ends_on, version: p.version, offers: p.offers.map(offerOut), live: popupLive(p) };
}

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date");
// A page of this site ("/search?q=brake") or a full https:// address.
const LinkStr = Text(1, 300).refine((v) => /^\/(?!\/)\S*$/.test(v) || /^https:\/\/\S+$/.test(v), "Start with / for a page of this site, or https://");

const OfferIn = z.object({
  title: Text(0, 80),
  message: LongText(0, 400),
  button_text: optional(Text(0, 30)),
  button_link: optional(LinkStr),
});

const PopupIn = z.object({
  enabled: z.boolean(),
  starts_on: optional(DateStr),
  ends_on: optional(DateStr),
  offers: z.array(OfferIn).length(OFFER_SLOTS),
});

// Shoppers: the offers to show now, or null.
api.route("GET", "/api/offer-popup", {}, async (ctx) => {
  const p = await load(ctx.db);
  if (!popupLive(p)) return null;
  return { version: p.version, offers: readyOffers(p).map(offerOut) };
});

api.route("GET", "/api/admin/offer-popup", { auth: "admin" }, async (ctx) => out(await load(ctx.db)));

api.route("PUT", "/api/admin/offer-popup", { auth: "admin", body: PopupIn, rate: "write" }, async (ctx) => {
  const b = ctx.body as z.infer<typeof PopupIn>;
  const before = await load(ctx.db);
  // Field names are "offers.N.field" so the editor can mark the right box on the right offer.
  const fields: Record<string, string> = {};
  b.offers.forEach((o, i) => {
    const filled = o.message || o.button_text || o.button_link || before.offers[i]!.image_path;
    if (!o.title && filled) fields[`offers.${i}.title`] = "Add a title, or clear this offer";
    if (o.button_text && !o.button_link) fields[`offers.${i}.button_link`] = "Add where the button goes";
    if (o.button_link && !o.button_text) fields[`offers.${i}.button_text`] = "Add the button text";
  });
  if (b.enabled && !b.offers.some((o, i) => offerReady({ ...o, image_path: before.offers[i]!.image_path }))) {
    const first = Math.max(0, b.offers.findIndex((o) => o.title));
    fields[`offers.${first}.${b.offers[first]!.title ? "message" : "title"}`] = b.offers[first]!.title
      ? "Add a message or a picture before switching the popup on"
      : "Add at least one offer before switching the popup on";
  }
  if (b.starts_on && b.ends_on && b.ends_on < b.starts_on) fields.ends_on = "The end date is before the start date";
  if (Object.keys(fields).length) throw badRequest("Check the highlighted fields.", "invalid", fields);
  const next: OfferPopup = {
    enabled: b.enabled,
    starts_on: b.starts_on || null,
    ends_on: b.ends_on || null,
    offers: b.offers.map((o, i) => ({
      title: o.title, message: o.message,
      button_text: o.button_text || null, button_link: o.button_link || null,
      image_path: before.offers[i]!.image_path,
    })),
    version: before.version + 1,
  };
  await save(ctx.db, next);
  await ctx.audit("settings.offer_popup", "settings", null, { enabled: next.enabled, offers: readyOffers(next).map((o) => o.title), starts_on: next.starts_on, ends_on: next.ends_on });
  return out(next);
});

function slotOf(ctx: Ctx): number {
  const slot = pathInt(ctx, "slot");
  if (slot < 1 || slot > OFFER_SLOTS) throw badRequest(`Choose offer 1 to ${OFFER_SLOTS}.`, "invalid");
  return slot - 1;
}

api.route("POST", "/api/admin/offer-popup/{slot:int}/image", { auth: "admin", upload: "image", rate: "upload" }, async (ctx) => {
  if (!ctx.upload) throw new Error("upload missing");
  const i = slotOf(ctx);
  const stored = await storeImage(ctx.upload.data, ctx.settings, "promo");
  const before = await load(ctx.db);
  before.offers[i] = { ...before.offers[i]!, image_path: stored.path };
  const next = { ...before, version: before.version + 1 };
  await save(ctx.db, next);
  await ctx.audit("settings.offer_popup_image", "settings", null, { offer: i + 1 });
  return out(next);
});

api.route("DELETE", "/api/admin/offer-popup/{slot:int}/image", { auth: "admin", rate: "write" }, async (ctx) => {
  const i = slotOf(ctx);
  const before = await load(ctx.db);
  before.offers[i] = { ...before.offers[i]!, image_path: null };
  const next = { ...before, version: before.version + 1 };
  await save(ctx.db, next);
  await ctx.audit("settings.offer_popup_image_removed", "settings", null, { offer: i + 1 });
  return out(next);
});
