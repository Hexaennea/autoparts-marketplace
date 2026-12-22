/**
 * Seller short code: the 4-character name shoppers and mechanics see ("LAKS, Chennai"), so the shop
 * name and phone stay private. Admins set it; one is made from the shop name when a seller applies.
 */
import type { Db } from "../db.js";

export const SHORT_CODE_RE = /^[A-Z0-9]{4}$/;

/** What shoppers see in place of a seller: code and city. Needs the sellers table aliased as `s`. */
export const SELLER_LABEL_SQL = "(s.short_code || COALESCE(', ' || NULLIF(s.city, ''), ''))";

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** A free code made from the shop name (same rule as migration 0020). */
export async function newShortCode(db: Db, shopName: string): Promise<string> {
  const base = shopName.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4).padEnd(4, "X");
  const taken = new Set(
    (await db.all("SELECT short_code FROM sellers WHERE short_code LIKE ?", [`${base.slice(0, 3)}%`])).map((r) => r.short_code as string),
  );
  if (!taken.has(base)) return base;
  for (const ch of ALPHABET) {
    const code = base.slice(0, 3) + ch;
    if (!taken.has(code)) return code;
  }
  for (;;) {
    const code = Array.from({ length: 4 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
    if (!(await db.one("SELECT 1 FROM sellers WHERE short_code = ?", [code]))) return code;
  }
}
