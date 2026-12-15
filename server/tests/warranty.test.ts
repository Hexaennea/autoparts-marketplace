import assert from "node:assert/strict";
import { test } from "node:test";
import { claimActions, claimRef, warrantyUntil } from "../src/services/warranty.js";
import { toneFor } from "../src/services/tones.js";

test("warranty end date is delivery plus months", () => {
  assert.equal(warrantyUntil("2026-01-15T10:00:00Z", 6)?.toISOString().slice(0, 10), "2026-07-15");
  assert.equal(warrantyUntil("2026-01-31T10:00:00Z", 1)?.toISOString().slice(0, 10), "2026-02-28");
  assert.equal(warrantyUntil("2026-01-15T10:00:00Z", 0), null);
  assert.equal(warrantyUntil(null, 6), null);
});

test("who can do what on a claim", () => {
  assert.deepEqual(claimActions({ status: "open" }, "seller"), ["replace", "refund", "decline"]);
  assert.deepEqual(claimActions({ status: "escalated" }, "seller"), []);
  assert.deepEqual(claimActions({ status: "escalated" }, "admin"), ["replace", "refund", "decline"]);
  assert.deepEqual(claimActions({ status: "replacing" }, "seller"), ["ship_replacement"]);
  assert.deepEqual(claimActions({ status: "refunded" }, "admin"), []);
  assert.equal(claimRef(7), "W00007");
});

test("claim notifications use the right tones", () => {
  assert.equal(toneFor("seller_warranty_claim"), "alert");
  assert.equal(toneFor("warranty_update"), "update");
  assert.equal(toneFor("admin_warranty_escalated"), "admin");
});
