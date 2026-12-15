import assert from "node:assert/strict";
import { test } from "node:test";
import { toneFor } from "../src/services/tones.js";

test("each notification kind gets its tone group", () => {
  assert.equal(toneFor("seller_new_order"), "new_order");
  assert.equal(toneFor("order_placed"), "new_order");
  assert.equal(toneFor("order_shipped"), "update");
  assert.equal(toneFor("order_cancelled"), "alert");
  assert.equal(toneFor("seller_low_stock"), "alert");
  assert.equal(toneFor("seller_listing_approved"), "approval");
  assert.equal(toneFor("admin_seller_application"), "admin");
  assert.equal(toneFor("test"), "update");
  assert.equal(toneFor(""), "update");
});
