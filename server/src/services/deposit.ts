// Seller security deposit. Partzit keeps a share of each payout (deposit_rate_bps) until the seller's
// deposit reaches deposit_target_paise. Warranty refunds come out of it. If it goes below zero the
// seller owes Partzit: the next payouts pay that back first (in full, before anything else), and the
// seller is reminded weekly until it is cleared or they pay it by UPI / bank (recorded by an admin).
// The balance is the sum of seller_deposit_ledger; every change is one row.

import type { Db } from "../db.js";
import { utcnow } from "../db.js";
import type { Settings } from "../config.js";
import { type Rules, getSettings } from "./commerce.js";
import { notify } from "./notify.js";

export type DepositKind = "payout_hold" | "warranty_refund" | "seller_payment" | "release" | "adjustment";

export const DEPOSIT_KIND_LABEL: Record<DepositKind, string> = {
  payout_hold: "Kept from payout",
  warranty_refund: "Warranty refund to buyer",
  seller_payment: "Paid by seller",
  release: "Deposit returned to seller",
  adjustment: "Adjustment by Partzit",
};

export async function depositBalance(db: Db, sellerId: number): Promise<number> {
  return Number(await db.scalar("SELECT COALESCE(SUM(amount_paise), 0) FROM seller_deposit_ledger WHERE seller_id = ?", [sellerId]));
}

/**
 * What to keep from a payout of `net`: first whatever the seller owes (balance below zero), then the
 * deposit share until the target is reached. Never more than `net`.
 */
export function depositCut(balance: number, net: number, rules: Pick<Rules, "deposit_target_paise" | "deposit_rate_bps">) {
  const pay = Math.max(0, net);
  const recover = Math.min(pay, Math.max(0, -balance));
  const after = balance + recover;
  const room = Math.max(0, rules.deposit_target_paise - after);
  const hold = Math.min(room, Math.round(((pay - recover) * rules.deposit_rate_bps) / 10_000));
  return { recover, hold, total: recover + hold };
}

/** Add one ledger row and keep `deposit_owed_since` in step with the new balance. Returns the balance. */
export async function addDepositEntry(
  db: Db,
  sellerId: number,
  kind: DepositKind,
  amountPaise: number,
  extra: { claimId?: number | null; payoutId?: number | null; note?: string | null; createdBy?: number | null } = {},
): Promise<number> {
  if (!amountPaise) return depositBalance(db, sellerId);
  // Serialise changes per seller so two refunds can't both read the same balance.
  await db.scalar("SELECT 1 FROM sellers WHERE id = ? FOR NO KEY UPDATE", [sellerId]);
  await db.execute(
    `INSERT INTO seller_deposit_ledger (seller_id, kind, amount_paise, claim_id, payout_id, note, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [sellerId, kind, Math.round(amountPaise), extra.claimId ?? null, extra.payoutId ?? null, extra.note ?? null, extra.createdBy ?? null, utcnow()],
  );
  const balance = await depositBalance(db, sellerId);
  if (balance < 0) await db.execute("UPDATE sellers SET deposit_owed_since = COALESCE(deposit_owed_since, ?) WHERE id = ?", [utcnow(), sellerId]);
  else await db.execute("UPDATE sellers SET deposit_owed_since = NULL WHERE id = ?", [sellerId]);
  return balance;
}

/** Sellers who have owed Partzit for a week or more: a reminder each week (and to the admins). */
export async function remindOwedDeposits(db: Db): Promise<number> {
  const due = await db.all(
    `SELECT s.id, s.user_id, s.display_name FROM sellers s
     WHERE s.deposit_owed_since IS NOT NULL AND s.deposit_owed_since < now() - interval '7 days'
       AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = s.user_id AND n.kind = 'seller_deposit_owed'
                       AND n.created_at > now() - interval '7 days')
     ORDER BY s.id LIMIT 50`,
  );
  const admins = due.length ? await db.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id") : [];
  for (const s of due) {
    const owed = -(await depositBalance(db, Number(s.id)));
    if (owed <= 0) continue;
    const amount = `₹${(owed / 100).toFixed(2)}`;
    await notify(db, Number(s.user_id), {
      kind: "seller_deposit_owed",
      title: `You owe Partzit ${amount}`,
      body: `Warranty refunds were more than your security deposit. It comes out of your next payout, or pay it by UPI / bank and tell Partzit support.`,
      link: "/seller/payouts",
    });
    for (const a of admins) {
      await notify(db, Number(a.id), {
        kind: "admin_deposit_owed",
        title: `${s.display_name} owes ${amount}`,
        body: "Warranty refunds went past this seller's security deposit a week or more ago and no payout has covered it yet.",
        link: `/admin/sellers/${s.id}`,
      });
    }
  }
  return due.length;
}

/** The deposit as the seller and admin screens show it: balance, rules and the latest entries. */
export async function depositOut(db: Db, settings: Settings, sellerId: number) {
  const rules = await getSettings(db, settings);
  const entries = await db.all(
    `SELECT l.id, l.kind, l.amount_paise, l.note, l.created_at, l.claim_id, p.reference AS payout_reference, u.full_name AS by_name
     FROM seller_deposit_ledger l LEFT JOIN payouts p ON p.id = l.payout_id LEFT JOIN users u ON u.id = l.created_by
     WHERE l.seller_id = ? ORDER BY l.id DESC LIMIT 100`,
    [sellerId],
  );
  const owedSince = await db.scalar("SELECT deposit_owed_since FROM sellers WHERE id = ?", [sellerId]);
  return {
    balance_paise: await depositBalance(db, sellerId),
    target_paise: rules.deposit_target_paise,
    rate_bps: rules.deposit_rate_bps,
    owed_since: owedSince ?? null,
    entries: entries.map((e) => ({
      id: e.id, kind: e.kind, amount_paise: Number(e.amount_paise), note: e.note ?? null, created_at: e.created_at,
      label: DEPOSIT_KIND_LABEL[e.kind as DepositKind] ?? e.kind, payout_reference: e.payout_reference ?? null,
      claim_ref: e.claim_id ? `W${String(e.claim_id).padStart(5, "0")}` : null, by: e.by_name ?? null,
    })),
  };
}
