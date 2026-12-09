// Mechanic accounts (two tiers) and payouts by invoice (single, bulk, hold).
import assert from "node:assert/strict";
import { test } from "node:test";
import { ADMIN, BUYER, BUYER_2, type Client, SELLER_A, SELLER_B, type TestEnv, checkout, productFor, setup } from "./helpers.js";

async function withEnv(fn: (env: TestEnv) => Promise<void>, overrides = {}) {
  const env = await setup(overrides);
  try {
    await fn(env);
  } finally {
    await env.close();
  }
}
const add = (client: Client, productId: number, quantity = 1) => client.put(`/api/cart/items/${productId}`, { quantity });
const GARAGE = { garage_name: "Priya Auto Works", phone: "9840011223", line1: "12 Mount Road", city: "Chennai", state: "Tamil Nadu", pincode: "600002" };

async function approve(env: TestEnv, admin: Client, email: string, tier: 1 | 2) {
  const id = await env.db.scalar("SELECT m.id FROM mechanics m JOIN users u ON u.id = m.user_id WHERE u.email = ?", [email]);
  const res = await admin.post(`/api/admin/mechanics/${id}/decision`, { action: "approve", tier });
  assert.equal(res.status, 200, res.text);
  return Number(id);
}

test("a garage applies, waits for approval, then buys at its tier price", () =>
  withEnv(async (env) => {
    const mech = await env.client(BUYER);
    const admin = await env.client(ADMIN);
    const product = await productFor(env.db, SELLER_A[0]);
    const list = Number(product.price_paise);

    assert.equal((await mech.get("/api/mechanic/home")).status, 404); // not a mechanic yet
    assert.equal((await mech.post("/api/mechanic/apply", { ...GARAGE, phone: "12" })).status, 422);
    const applied = await mech.post("/api/mechanic/apply", GARAGE);
    assert.equal(applied.status, 201, applied.text);
    assert.equal(applied.body.data.status, "pending");
    assert.equal((await mech.post("/api/mechanic/apply", GARAGE)).status, 409);
    assert.equal((await mech.get("/api/auth/session")).body.data.user.mechanic.status, "pending");
    // Admins are told; sellers and admins cannot become mechanics.
    assert.ok(await env.db.scalar("SELECT 1 FROM notifications WHERE kind = 'admin_mechanic_application'"));
    assert.equal((await (await env.client(SELLER_A)).post("/api/mechanic/apply", GARAGE)).status, 403);

    // Pending: regular price.
    await add(mech, product.id, 2);
    let cart = (await mech.get("/api/cart")).body.data;
    assert.equal(cart.mechanic, null);
    assert.equal(cart.groups[0].lines[0].price_paise, list);

    // Approved into tier 2: 5% off each unit, shown in the cart straight away.
    const list1 = (await admin.get("/api/admin/mechanics?status=pending")).body.data;
    assert.equal(list1.items.length, 1);
    assert.deepEqual(list1.tiers.map((t: any) => [t.discount_bps, t.commission_bps]), [[300, 500], [500, 300]]);
    await approve(env, admin, BUYER[0], 2);
    assert.ok(await env.db.scalar("SELECT 1 FROM notifications WHERE kind = 'mechanic_approved'"));
    cart = (await mech.get("/api/cart")).body.data;
    const unit = Math.round(list * 0.95);
    assert.deepEqual(cart.mechanic, { tier: 2, discount_bps: 500 });
    assert.equal(cart.groups[0].lines[0].price_paise, unit);
    assert.equal(cart.groups[0].lines[0].list_price_paise, list);
    assert.equal(cart.summary.mechanic_discount_paise, (list - unit) * 2);
    assert.equal(cart.summary.items_paise, unit * 2);
    const home = (await mech.get("/api/mechanic/home")).body.data;
    assert.deepEqual(home.terms, { tier: 2, discount_bps: 500 });
    assert.equal(home.mechanic.garage_name, GARAGE.garage_name);

    // The order is charged at the trade price, remembers the tier, and uses the tier's commission (3%).
    const placed = await checkout(mech);
    assert.equal(placed.status, 201, placed.text);
    const order = placed.body.data;
    assert.equal(order.mechanic_tier, 2);
    assert.equal(order.mechanic_discount_paise, (list - unit) * 2);
    assert.equal(order.items_paise, unit * 2);
    const f = (await env.db.one("SELECT * FROM fulfilments WHERE order_id = ?", [order.id]))!;
    assert.equal(f.commission_bps, 300);
    assert.equal(Number(f.commission_paise), Math.round(unit * 2 * 0.03));
    const item = (await env.db.one("SELECT * FROM order_items WHERE fulfilment_id = ?", [f.id]))!;
    assert.equal(Number(item.unit_price_paise), unit);
    assert.equal(Number(item.list_price_paise), list);
    assert.equal(Number(item.line_total_paise), unit * 2);

    // Another shopper still pays the list price and the standard 8%.
    const shopper = await env.client(BUYER_2);
    await add(shopper, product.id, 1);
    const normal = (await checkout(shopper)).body.data;
    assert.equal(normal.mechanic_tier, null);
    assert.equal(normal.items_paise, list);
    assert.equal((await env.db.one("SELECT commission_bps FROM fulfilments WHERE order_id = ?", [normal.id]))!.commission_bps, 800);

    // "Order again" refills the cart from the earlier order; the home screen lists what they buy.
    assert.equal((await mech.get("/api/cart")).body.data.groups.length, 0);
    const again = await mech.post(`/api/mechanic/reorder/${order.id}`, {});
    assert.equal(again.body.data.added, 1);
    assert.equal((await mech.get("/api/cart")).body.data.groups[0].lines[0].quantity, 2);
    assert.equal((await mech.post(`/api/mechanic/reorder/${normal.id}`, {})).status, 404); // someone else's order
    const home2 = (await mech.get("/api/mechanic/home")).body.data;
    assert.equal(home2.recent_orders[0].number, order.number);
    assert.equal(home2.frequent[0].id, product.id);
  }));

test("admin controls tiers: move, suspend, reinstate, change the percentages", () =>
  withEnv(async (env) => {
    const mech = await env.client(BUYER);
    const admin = await env.client(ADMIN);
    const product = await productFor(env.db, SELLER_A[0]);
    const list = Number(product.price_paise);
    await mech.post("/api/mechanic/apply", GARAGE);
    const id = await approve(env, admin, BUYER[0], 1);
    await add(mech, product.id, 1);
    const price = async () => (await mech.get("/api/cart")).body.data.groups[0].lines[0].price_paise;
    assert.equal(await price(), Math.round(list * 0.97));

    assert.equal((await admin.post(`/api/admin/mechanics/${id}/decision`, { action: "tier", tier: 2 })).body.data.tier, 2);
    assert.equal(await price(), Math.round(list * 0.95));
    assert.equal((await admin.post(`/api/admin/mechanics/${id}/decision`, { action: "approve" })).status, 409); // already approved
    assert.equal((await admin.post(`/api/admin/mechanics/${id}/decision`, { action: "suspend" })).status, 422); // needs a reason
    assert.equal((await admin.post(`/api/admin/mechanics/${id}/decision`, { action: "suspend", note: "Documents expired" })).status, 200);
    assert.equal(await price(), list);
    assert.equal((await mech.get("/api/mechanic/home")).body.data.terms, null);
    assert.equal((await admin.post(`/api/admin/mechanics/${id}/decision`, { action: "reinstate" })).status, 200);
    assert.equal(await price(), Math.round(list * 0.95));

    // The percentages are admin settings; the other settings keep their values.
    const before = (await admin.get("/api/admin/settings")).body.data;
    const saved = await admin.put("/api/admin/settings", {
      commission_bps: before.commission_bps, shipping_fee_paise: before.shipping_fee_paise,
      free_shipping_threshold_paise: before.free_shipping_threshold_paise, return_window_days: before.return_window_days,
      mechanic_t1_discount_bps: 200, mechanic_t1_commission_bps: 600, mechanic_t2_discount_bps: 800, mechanic_t2_commission_bps: 100,
    });
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.body.data.mechanic_t2_discount_bps, 800);
    assert.equal(await price(), Math.round(list * 0.92));
    // An older admin page that doesn't send the tier fields must not wipe them.
    const partial = await admin.put("/api/admin/settings", {
      commission_bps: 900, shipping_fee_paise: before.shipping_fee_paise,
      free_shipping_threshold_paise: before.free_shipping_threshold_paise, return_window_days: before.return_window_days,
    });
    assert.equal(partial.body.data.mechanic_t2_discount_bps, 800);
    assert.equal(partial.body.data.commission_bps, 900);
    // Only admins manage mechanics.
    assert.equal((await mech.get("/api/admin/mechanics")).status, 403);
    const audit = await env.db.all("SELECT action FROM audit_log WHERE entity = 'mechanic' ORDER BY id");
    assert.deepEqual(audit.map((a) => a.action), ["mechanic.applied", "mechanic.approve", "mechanic.tier", "mechanic.suspend", "mechanic.reinstate"]);
  }));

/** A delivered order past the return window, so it is due for payout. Returns the fulfilment id. */
async function deliveredOrder(env: TestEnv, buyer: Client, sellerEmail: string, key: string): Promise<number> {
  const seller = await env.client([sellerEmail, "Demo@12345"]);
  const product = await productFor(env.db, sellerEmail);
  await add(buyer, product.id, 1);
  const order = (await checkout(buyer, "cod", key)).body.data;
  const fid = order.fulfilments[0].id;
  for (const [action, body] of [["pack", {}], ["ship", { carrier: "DTDC", tracking_number: `DT${key.slice(-8)}` }], ["deliver", {}]] as Array<[string, object]>) {
    assert.equal((await seller.post(`/api/seller/orders/${fid}/${action}`, body)).status, 200);
  }
  await env.db.execute("UPDATE fulfilments SET delivered_at = now() - interval '30 days' WHERE id = ?", [fid]);
  return fid;
}

test("payouts: pay chosen invoices, hold a problem invoice, settle several sellers in bulk", () =>
  withEnv(async (env) => {
    const buyer = await env.client(BUYER);
    const admin = await env.client(ADMIN);
    // Start clean: settle whatever the demo data already has due.
    await env.db.execute("UPDATE fulfilments SET delivered_at = now() WHERE status = 'delivered' AND payout_id IS NULL");
    const a1 = await deliveredOrder(env, buyer, SELLER_A[0], "payout-key-0000000001");
    const a2 = await deliveredOrder(env, buyer, SELLER_A[0], "payout-key-0000000002");
    const a3 = await deliveredOrder(env, buyer, SELLER_A[0], "payout-key-0000000003");
    const b1 = await deliveredOrder(env, buyer, SELLER_B[0], "payout-key-0000000004");
    const sellerOf = async (fid: number) => Number(await env.db.scalar("SELECT seller_id FROM fulfilments WHERE id = ?", [fid]));
    const A = await sellerOf(a1), B = await sellerOf(b1);
    const due = async () => (await admin.get("/api/admin/payouts")).body.data.sellers as any[];
    const rowA = (await due()).find((s) => s.id === A);
    assert.deepEqual(rowA.lines.map((l: any) => l.id).sort(), [a1, a2, a3].sort());
    assert.ok(rowA.lines.every((l: any) => l.invoice_number && l.order_number && l.net_paise > 0));

    // A problem with one invoice: hold it with a note. It leaves the "due" list and can't be paid.
    const held = await admin.post(`/api/admin/fulfilments/${a3}/payout-hold`, { hold: true, note: "Buyer reported a damaged part" });
    assert.equal(held.status, 200, held.text);
    const afterHold = (await due()).find((s) => s.id === A);
    assert.deepEqual(afterHold.lines.map((l: any) => l.id).sort(), [a1, a2].sort());
    assert.equal(afterHold.held_lines[0].hold_note, "Buyer reported a damaged part");
    assert.equal((await admin.post("/api/admin/payouts", { seller_id: A, fulfilment_ids: [a3] })).status, 409);
    const sellerView = (await (await env.client(SELLER_A)).get("/api/seller/payouts")).body.data;
    assert.equal(sellerView.on_hold[0].id, a3);

    // Single settle of just one chosen invoice: the other stays due.
    const one = await admin.post("/api/admin/payouts", { seller_id: A, fulfilment_ids: [a1] });
    assert.equal(one.status, 201, one.text);
    assert.equal(one.body.data.fulfilment_count, 1);
    assert.equal(await env.db.scalar("SELECT payout_id FROM fulfilments WHERE id = ?", [a2]), null);
    assert.equal((await admin.post("/api/admin/payouts", { seller_id: A, fulfilment_ids: [a1] })).status, 409); // already paid
    assert.equal((await admin.post("/api/admin/payouts", { seller_id: A, fulfilment_ids: [b1] })).status, 409); // another seller's invoice

    // Bulk: both sellers in one go, sharing a batch reference. All or nothing.
    const bad = await admin.post("/api/admin/payouts/bulk", { payouts: [{ seller_id: A }, { seller_id: B, fulfilment_ids: [a2] }] });
    assert.equal(bad.status, 409);
    assert.equal(await env.db.scalar("SELECT payout_id FROM fulfilments WHERE id = ?", [a2]), null); // nothing was paid
    assert.equal((await admin.post("/api/admin/payouts/bulk", { payouts: [{ seller_id: A }, { seller_id: A }] })).status, 400);
    const bulk = await admin.post("/api/admin/payouts/bulk", { payouts: [{ seller_id: A }, { seller_id: B, fulfilment_ids: [b1] }] });
    assert.equal(bulk.status, 201, bulk.text);
    assert.match(bulk.body.data.batch_reference, /^PB-\d{6}-[0-9A-F]{6}$/);
    assert.equal(bulk.body.data.payouts.length, 2);
    assert.equal(bulk.body.data.total_net_paise, bulk.body.data.payouts.reduce((s: number, p: any) => s + p.net_paise, 0));
    assert.equal(Number(await env.db.scalar("SELECT COUNT(*) FROM payouts WHERE batch_reference = ?", [bulk.body.data.batch_reference])), 2);
    assert.ok(await env.db.scalar("SELECT payout_id FROM fulfilments WHERE id = ?", [a2]));
    assert.ok(await env.db.scalar("SELECT payout_id FROM fulfilments WHERE id = ?", [b1]));
    assert.equal(await env.db.scalar("SELECT payout_id FROM fulfilments WHERE id = ?", [a3]), null); // still on hold

    // Released, the held invoice becomes payable again; a paid one can't be put on hold.
    assert.equal((await admin.post(`/api/admin/fulfilments/${a1}/payout-hold`, { hold: true, note: "x" })).status, 409);
    assert.equal((await admin.post(`/api/admin/fulfilments/${a3}/payout-hold`, { hold: false })).body.data.hold_note, null);
    const last = await admin.post("/api/admin/payouts", { seller_id: A });
    assert.equal(last.status, 201);
    assert.equal(last.body.data.fulfilment_count, 1);
    assert.equal((await admin.post("/api/admin/payouts", { seller_id: A })).status, 409); // nothing left
  }));
