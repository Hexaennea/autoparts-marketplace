import assert from "node:assert/strict";
import { test } from "node:test";
import { depositCut } from "../src/services/deposit.js";

const rules = { deposit_target_paise: 1_000_000, deposit_rate_bps: 2000 }; // ₹10,000, 20%

test("new seller: 20% of the payout goes to the deposit", () => {
  assert.deepEqual(depositCut(0, 500_000, rules), { recover: 0, hold: 100_000, total: 100_000 });
});

test("never more than what fills the deposit", () => {
  assert.deepEqual(depositCut(950_000, 500_000, rules), { recover: 0, hold: 50_000, total: 50_000 });
  assert.deepEqual(depositCut(1_000_000, 500_000, rules), { recover: 0, hold: 0, total: 0 });
});

test("money owed is paid back first, then the deposit share", () => {
  // owes ₹800, payout ₹5,000: ₹800 back, then 20% of ₹4,200 = ₹840
  assert.deepEqual(depositCut(-80_000, 500_000, rules), { recover: 80_000, hold: 84_000, total: 164_000 });
});

test("a payout smaller than the debt is kept whole; the rest stays owed", () => {
  assert.deepEqual(depositCut(-80_000, 50_000, rules), { recover: 50_000, hold: 0, total: 50_000 });
});

test("deposit off", () => {
  assert.deepEqual(depositCut(0, 500_000, { deposit_target_paise: 0, deposit_rate_bps: 2000 }), { recover: 0, hold: 0, total: 0 });
});
