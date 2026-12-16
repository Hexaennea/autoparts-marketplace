import assert from "node:assert/strict";
import { test } from "node:test";
import { type OfferPopup, offerReady, parsePopup, popupLive, readyOffers, todayIndia } from "../src/api/promo.js";

const offer = (title: string, message = "Details", image_path: string | null = null) => ({ title, message, button_text: null, button_link: null, image_path });
const base: OfferPopup = { enabled: true, starts_on: null, ends_on: null, offers: [offer("Sale"), offer(""), offer("")], version: 1 };

test("offer popup shows only when switched on with at least one titled offer", () => {
  assert.equal(popupLive(base, "2026-12-15"), true);
  assert.equal(popupLive({ ...base, enabled: false }, "2026-12-15"), false);
  assert.equal(popupLive({ ...base, offers: [offer(""), offer(""), offer("")] }, "2026-12-15"), false);
  assert.equal(popupLive({ ...base, offers: [offer(""), offer(""), offer("Third")] }, "2026-12-15"), true);
});

test("only offers with a title are shown, in order", () => {
  assert.deepEqual(readyOffers({ ...base, offers: [offer("A"), offer(" "), offer("C")] }).map((o) => o.title), ["A", "C"]);
});

test("offer popup start and end days are both inclusive", () => {
  const p = { ...base, starts_on: "2026-12-10", ends_on: "2026-12-20" };
  assert.equal(popupLive(p, "2026-12-09"), false);
  assert.equal(popupLive(p, "2026-12-10"), true);
  assert.equal(popupLive(p, "2026-12-20"), true);
  assert.equal(popupLive(p, "2026-12-21"), false);
});

test("the older one-offer setting becomes offer 1", () => {
  const p = parsePopup(JSON.stringify({ enabled: true, title: "Old", message: "Hi", button_text: null, button_link: null, image_path: "promo/a.webp", starts_on: null, ends_on: "2026-12-31", version: 4 }));
  assert.equal(p.offers.length, 3);
  assert.equal(p.offers[0]!.title, "Old");
  assert.equal(p.offers[0]!.image_path, "promo/a.webp");
  assert.equal(p.offers[1]!.title, "");
  assert.equal(p.ends_on, "2026-12-31");
  assert.equal(p.version, 4);
  assert.equal(parsePopup(null).offers.length, 3);
  assert.equal(parsePopup("not json").enabled, false);
});

test("offer popup uses India time for today", () => {
  assert.equal(todayIndia(Date.UTC(2026, 11, 15, 19, 0)), "2026-12-16"); // 00:30 IST
  assert.equal(todayIndia(Date.UTC(2026, 11, 15, 18, 0)), "2026-12-15"); // 23:30 IST
});

test("a title alone is not an offer: it needs a message or a picture", () => {
  assert.equal(offerReady(offer("Sale", "")), false);
  assert.equal(offerReady(offer("Sale", "  ")), false);
  assert.equal(offerReady(offer("Sale", "10% off")), true);
  assert.equal(offerReady(offer("Sale", "", "promo/a.webp")), true);
  assert.equal(offerReady(offer("", "10% off")), false);
  // Only title-only offers: no popup at all.
  assert.equal(popupLive({ ...base, offers: [offer("A", ""), offer("B", ""), offer("")] }, "2026-12-15"), false);
});
