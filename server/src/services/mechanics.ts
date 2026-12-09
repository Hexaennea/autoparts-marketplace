// Mechanics: garages that buy at a trade discount. An admin approves each one into tier 1 or tier 2.
import type { Settings } from "../config.js";
import type { Db } from "../db.js";
import { getSettings } from "./commerce.js";

export interface MechanicTerms {
  tier: 1 | 2;
  /** Taken off every part's price for this mechanic, in basis points (300 = 3%). */
  discountBps: number;
  /** What the marketplace charges the seller on this mechanic's orders, in basis points. */
  commissionBps: number;
}

export interface TierRule { tier: 1 | 2; discount_bps: number; commission_bps: number }

export async function tierRules(db: Db, settings: Settings): Promise<[TierRule, TierRule]> {
  const r = await getSettings(db, settings);
  return [
    { tier: 1, discount_bps: r.mechanic_t1_discount_bps, commission_bps: r.mechanic_t1_commission_bps },
    { tier: 2, discount_bps: r.mechanic_t2_discount_bps, commission_bps: r.mechanic_t2_commission_bps },
  ];
}

/** The trade terms for this user, or null when they are not an approved mechanic. */
export async function mechanicTerms(db: Db, settings: Settings, userId: number): Promise<MechanicTerms | null> {
  const row = await db.one("SELECT tier FROM mechanics WHERE user_id = ? AND status = 'approved'", [userId]);
  if (!row) return null;
  const rule = (await tierRules(db, settings))[Number(row.tier) === 2 ? 1 : 0];
  return { tier: rule.tier, discountBps: rule.discount_bps, commissionBps: rule.commission_bps };
}

/** A part's price for a mechanic: the discount is taken per unit and rounded to the paisa. */
export function mechanicUnitPaise(listPaise: number, discountBps: number): number {
  return Math.round((listPaise * (10_000 - discountBps)) / 10_000);
}

export function mechanicOut(row: Record<string, unknown> | null | undefined) {
  if (!row || row.mechanic_id === null || row.mechanic_id === undefined) return null;
  return { id: row.mechanic_id, status: row.mechanic_status, tier: row.mechanic_tier, garage_name: row.garage_name };
}
