// Order list pages (seller, admin): tab counts follow the search box; odd status values don't crash.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ADMIN, BUYER, SELLER_A, type TestEnv, checkout, productFor, setup } from "./helpers.js";

async function withEnv(fn: (env: TestEnv) => Promise<void>) {
  const env = await setup();
  try {
    await fn(env);
  } finally {
    await env.close();
  }
}

test("seller order tab counts are narrowed by the search box", () =>
  withEnv(async (env) => {
    const buyer = await env.client(BUYER);
    const product = await productFor(env.db, SELLER_A[0]);
    await buyer.put(`/api/cart/items/${product.id}`, { quantity: 1 });
    const placed = await checkout(buyer, "cod", `lists-key-${Date.now()}-abcdefgh`);
    assert.equal(placed.status, 201, placed.text);
    const number: string = placed.body.data.number;

    const seller = await env.client(SELLER_A);
    const all = await seller.get("/api/seller/orders");
    assert.equal(all.status, 200, all.text);
    const found = await seller.get(`/api/seller/orders?q=${encodeURIComponent(number)}`);
    assert.equal(found.status, 200, found.text);
    assert.equal(found.body.data.total, 1);
    assert.equal(found.body.data.counts.all, 1, "the All tab shows how many match the search");
    assert.equal(found.body.data.counts.to_ship, 1);
    assert.ok(all.body.data.counts.all > 1, "without a search every order counts");

    const none = await seller.get("/api/seller/orders?q=NO-SUCH-ORDER-999");
    assert.equal(none.body.data.counts.all, 0);
  }));

test("admin orders: a status that is an object property name is not a crash", () =>
  withEnv(async (env) => {
    const admin = await env.client(ADMIN);
    for (const status of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      const res = await admin.get(`/api/admin/orders?status=${status}`);
      assert.ok(res.status < 500, `status=${status} gave ${res.status}: ${res.text}`);
    }
  }));
