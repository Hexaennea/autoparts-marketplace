// Warranty claims: a buyer reports a faulty part while it is under warranty; the seller replaces it,
// refunds it or declines; a declined buyer can ask Partzit support, and an admin decides finally.
//
//   open ──seller/admin──▶ replacing ──replacement shipped──▶ replaced
//     │ ├──seller/admin──▶ refunded
//     │ └──seller─────────▶ declined ──buyer escalates──▶ escalated ──admin──▶ replacing / refunded / closed
//
// Replacement delivery is on the seller (the buyer pays nothing more). While a claim is open the
// shipment's payout is held, so the seller is not paid for a part that may come back. A refund that
// Partzit pays out is taken from the seller security deposit (services/deposit.ts).

import type { Db, Row } from "../db.js";
import { DAY, utcnow } from "../db.js";
import { ApiError, conflict } from "../http.js";
import { paymentGateway } from "./payments.js";
import { mediaUrl } from "./catalog.js";
import { notify } from "./notify.js";
import { addDepositEntry } from "./deposit.js";
import { SELLER_LABEL_SQL } from "./seller-code.js";

export type ClaimStatus = "open" | "replacing" | "replaced" | "refunded" | "declined" | "escalated" | "closed";
export const ACTIVE_CLAIM: ClaimStatus[] = ["open", "replacing", "escalated"];

export const CLAIM_STATUS_LABEL: Record<ClaimStatus, string> = {
  open: "Waiting for the seller",
  replacing: "Replacement being sent",
  replaced: "Replacement sent",
  refunded: "Refunded",
  declined: "Declined by the seller",
  escalated: "With Partzit support",
  closed: "Closed by Partzit support",
};

/** How long after a decline the buyer can still ask Partzit support. */
export const ESCALATE_DAYS = 15;
/** A claim with no answer after this many days alerts the seller again and the admins. */
export const REMIND_DAYS = 3;

/** The last day of the warranty: delivery date plus the months promised at sale. Null = no warranty. */
export function warrantyUntil(deliveredAt: unknown, months: number): Date | null {
  if (!deliveredAt || !months) return null;
  const d = new Date(deliveredAt as string);
  const end = new Date(d);
  end.setMonth(end.getMonth() + months);
  if (end.getDate() !== d.getDate()) end.setDate(0); // 31 Jan + 1 month = 28/29 Feb, not 2-3 Mar
  return end;
}

export const claimRef = (id: unknown) => `W${String(id).padStart(5, "0")}`;
const holdNote = (id: unknown) => `Warranty claim ${claimRef(id)} is open`;

/** Hold the shipment payout while a claim is open (only if not paid and not already held). */
export async function holdPayout(db: Db, fulfilmentId: number, claimId: number): Promise<void> {
  await db.execute(
    "UPDATE fulfilments SET payout_hold_note = ? WHERE id = ? AND payout_id IS NULL AND payout_hold_note IS NULL",
    [holdNote(claimId), fulfilmentId],
  );
}

/** Lift this claim's hold (leaves any other hold an admin placed). */
async function releasePayout(db: Db, fulfilmentId: number, claimId: number): Promise<void> {
  await db.execute("UPDATE fulfilments SET payout_hold_note = NULL WHERE id = ? AND payout_hold_note = ?", [fulfilmentId, holdNote(claimId)]);
}

/** Claim with what the screens need (order number, part, seller and buyer names). */
export async function loadClaim(db: Db, id: number, { lock = false } = {}): Promise<Row | null> {
  const claim = await db.one(`SELECT * FROM warranty_claims WHERE id = ?${lock ? " FOR UPDATE" : ""}`, [id]);
  if (!claim) return null;
  const extra = await db.one(
    `SELECT o.number AS order_number, o.payment_method, o.payment_status, o.payment_ref,
            i.title, i.brand, i.part_number, i.sku, i.unit_price_paise, i.quantity AS bought, i.warranty_months, i.product_id,
            f.delivered_at, f.payout_id, f.payout_hold_note,
            s.display_name AS seller_name, ${SELLER_LABEL_SQL} AS seller_label, s.user_id AS seller_user_id, s.phone AS seller_phone,
            u.full_name AS buyer_name, u.email AS buyer_email, u.phone AS buyer_phone,
            (SELECT m.thumb_path FROM media m WHERE m.product_id = i.product_id ORDER BY m.position, m.id LIMIT 1) AS thumb
     FROM warranty_claims c
     JOIN orders o ON o.id = c.order_id JOIN order_items i ON i.id = c.order_item_id JOIN fulfilments f ON f.id = c.fulfilment_id
     JOIN sellers s ON s.id = c.seller_id JOIN users u ON u.id = c.buyer_id
     WHERE c.id = ?`,
    [id],
  );
  return { ...claim, ...extra };
}

export async function claimOut(db: Db, c: Row, perspective: "buyer" | "seller" | "admin") {
  const photos = await db.all("SELECT path, thumb_path FROM warranty_photos WHERE claim_id = ? ORDER BY position, id", [c.id]);
  const until = warrantyUntil(c.delivered_at, Number(c.warranty_months));
  const status = c.status as ClaimStatus;
  const out: Record<string, unknown> = {
    id: c.id,
    ref: claimRef(c.id),
    status,
    status_label: CLAIM_STATUS_LABEL[status] ?? status,
    decided_by: c.decided_by ?? null,
    order: { id: c.order_id, number: c.order_number, payment_method: c.payment_method },
    item: {
      id: c.order_item_id, title: c.title, brand: c.brand, part_number: c.part_number, sku: c.sku, product_id: c.product_id,
      unit_price_paise: Number(c.unit_price_paise), image: mediaUrl(c.thumb),
    },
    quantity: Number(c.quantity),
    claim_value_paise: Number(c.unit_price_paise) * Number(c.quantity),
    warranty_months: Number(c.warranty_months),
    delivered_at: c.delivered_at,
    warranty_until: until ? until.toISOString() : null,
    problem: c.problem,
    photos: photos.map((p) => ({ url: mediaUrl(p.path), thumb: mediaUrl(p.thumb_path) })),
    seller: { id: c.seller_id, name: perspective === "buyer" ? c.seller_label : c.seller_name },
    seller_note: c.seller_note ?? null,
    escalation_reason: c.escalation_reason ?? null,
    admin_note: c.admin_note ?? null,
    refund_paise: Number(c.refund_paise ?? 0),
    refund_reference: c.refund_reference ?? null,
    replacement: c.replacement_awb ? { carrier: c.replacement_carrier, tracking_number: c.replacement_awb } : null,
    created_at: c.created_at,
    responded_at: c.responded_at ?? null,
    resolved_at: c.resolved_at ?? null,
  };
  if (perspective !== "buyer") {
    out.buyer = { name: c.buyer_name, phone: c.buyer_phone ?? null, ...(perspective === "admin" ? { email: c.buyer_email } : {}) };
    out.overdue = status === "open" && Date.now() - new Date(c.created_at).getTime() > REMIND_DAYS * DAY;
  }
  if (perspective === "admin") {
    out.seller_phone = c.seller_phone;
    out.payout = { paid: c.payout_id !== null, hold_note: c.payout_hold_note ?? null };
  }
  if (perspective === "buyer") {
    out.can_escalate = status === "declined" && Date.now() - new Date(c.responded_at ?? c.updated_at).getTime() <= ESCALATE_DAYS * DAY;
  }
  out.actions = claimActions(c, perspective);
  return out;
}

/** What each side may do now. */
export function claimActions(c: Row, perspective: "buyer" | "seller" | "admin"): string[] {
  const s = c.status as ClaimStatus;
  if (perspective === "seller") {
    if (s === "open") return ["replace", "refund", "decline"];
    if (s === "replacing") return ["ship_replacement"];
    return [];
  }
  if (perspective === "admin") {
    if (s === "open" || s === "escalated") return ["replace", "refund", "decline"];
    if (s === "replacing") return ["ship_replacement"];
    return [];
  }
  return [];
}

export interface DecisionIn {
  note?: string | null;
  refund_reference?: string | null;
  carrier?: string | null;
  tracking_number?: string | null;
}

/**
 * Apply a seller or admin decision to a locked claim (from loadClaim with lock). Returns nothing;
 * notifications go to the buyer (and to the seller when an admin decides).
 */
export async function decideClaim(
  db: Db,
  c: Row,
  action: string,
  actor: "seller" | "admin",
  actorUserId: number,
  body: DecisionIn,
): Promise<void> {
  if (!claimActions(c, actor).includes(action)) throw conflict("That isn't possible for this claim any more. Refresh the page.", "invalid_state");
  const now = utcnow();
  const note = body.note?.trim() || null;
  const ref = claimRef(c.id);
  let buyerTitle = "";
  let buyerBody = "";

  if (action === "replace") {
    await db.execute(
      `UPDATE warranty_claims SET status = 'replacing', decided_by = ?, ${actor === "seller" ? "seller_note" : "admin_note"} = ?,
         responded_at = COALESCE(responded_at, ?), updated_at = ? WHERE id = ?`,
      [actor, note, now, now, c.id],
    );
    buyerTitle = `Replacement approved · ${ref}`;
    buyerBody = `${actor === "admin" ? "Partzit support" : c.seller_label} will send you a new ${c.title}. You'll get the tracking number here once it ships.${note ? ` Note: ${note}` : ""}`;
  } else if (action === "ship_replacement") {
    const carrier = body.carrier?.trim();
    const awb = body.tracking_number?.trim().toUpperCase();
    if (!carrier || !awb || !/^[A-Z0-9-]{6,40}$/.test(awb)) {
      throw new ApiError(422, "validation_error", "Enter the courier and its tracking number.", {
        fields: { ...(carrier ? {} : { carrier: "Required." }), ...(awb && /^[A-Z0-9-]{6,40}$/.test(awb) ? {} : { tracking_number: "6–40 letters or numbers." }) },
      });
    }
    await db.execute(
      `UPDATE warranty_claims SET status = 'replaced', replacement_carrier = ?, replacement_awb = ?, resolved_at = ?, updated_at = ? WHERE id = ?`,
      [carrier, awb, now, now, c.id],
    );
    await releasePayout(db, Number(c.fulfilment_id), Number(c.id));
    buyerTitle = `Replacement shipped · ${ref}`;
    buyerBody = `Your new ${c.title} is on the way with ${carrier} (tracking ${awb}).`;
  } else if (action === "refund") {
    const amount = Number(c.unit_price_paise) * Number(c.quantity);
    let reference = body.refund_reference?.trim() || null;
    const online = c.payment_method === "online" && ["paid", "partially_refunded"].includes(String(c.payment_status));
    const provider = online
      ? await db.scalar("SELECT provider FROM payments WHERE order_id = ? AND status = 'succeeded' ORDER BY id DESC LIMIT 1", [c.order_id])
      : null;
    if (provider === "razorpay") {
      const gateway = paymentGateway();
      if (!gateway) throw new ApiError(503, "refunds_unavailable", "Online refunds aren't set up on this server.");
      const refund = await gateway.refund(String(c.payment_ref), amount, { order: String(c.order_number), warranty_claim: ref });
      reference = `Razorpay ${refund.id}`;
    } else if (!reference) {
      throw new ApiError(422, "validation_error", "This order wasn't paid online. Pay the buyer back by UPI or bank transfer and enter its reference.", {
        fields: { refund_reference: "Enter the UPI or bank transfer reference." },
      });
    }
    await db.execute(
      `UPDATE warranty_claims SET status = 'refunded', decided_by = ?, ${actor === "seller" ? "seller_note" : "admin_note"} = ?, refund_paise = ?,
         refund_reference = ?, responded_at = COALESCE(responded_at, ?), resolved_at = ?, updated_at = ? WHERE id = ?`,
      [actor, note, amount, reference, now, now, now, c.id],
    );
    // Who paid the buyer: Partzit (Razorpay refund, or an admin paying a COD buyer) takes it from the
    // seller deposit; a seller paying their COD buyer directly settles it themselves.
    await releasePayout(db, Number(c.fulfilment_id), Number(c.id));
    if (provider === "razorpay" || actor === "admin") {
      const balance = await addDepositEntry(db, Number(c.seller_id), "warranty_refund", -amount, {
        claimId: Number(c.id), note: `${ref} · ${c.title} · order ${c.order_number}`, createdBy: actorUserId,
      });
      await notify(db, Number(c.seller_user_id), {
        kind: "seller_deposit_used",
        title: `₹${(amount / 100).toFixed(2)} taken from your deposit`,
        body: `Warranty refund ${ref} for ${c.title}. Your security deposit is now ₹${(balance / 100).toFixed(2)}${balance < 0 ? ": the amount owed comes out of your next payout" : ""}.`,
        link: "/seller/payouts",
      });
    }
    buyerTitle = `Refund approved · ${ref}`;
    buyerBody = `₹${(amount / 100).toFixed(2)} for ${c.title} is being refunded${provider === "razorpay" ? " to your original payment method (5–7 working days)" : ` (${reference})`}.`;
  } else if (action === "decline") {
    if (!note || note.length < 5) {
      throw new ApiError(422, "validation_error", "Tell the buyer why.", { fields: { note: "Explain the reason (at least 5 characters)." } });
    }
    const status = actor === "admin" ? "closed" : "declined";
    await db.execute(
      `UPDATE warranty_claims SET status = ?, decided_by = ?, ${actor === "seller" ? "seller_note" : "admin_note"} = ?,
         responded_at = COALESCE(responded_at, ?), resolved_at = ?, updated_at = ? WHERE id = ?`,
      [status, actor, note, now, now, now, c.id],
    );
    await releasePayout(db, Number(c.fulfilment_id), Number(c.id));
    buyerTitle = actor === "admin" ? `Claim closed · ${ref}` : `Claim declined · ${ref}`;
    buyerBody = actor === "admin"
      ? `Partzit support reviewed your claim for ${c.title} and closed it: ${note}`
      : `${c.seller_label} declined your claim for ${c.title}: ${note}. If you disagree, you can ask Partzit support from the claim page.`;
  } else {
    throw conflict("Unknown action.", "invalid_state");
  }

  await notify(db, Number(c.buyer_id), {
    kind: action === "decline" ? "warranty_declined" : "warranty_update",
    title: buyerTitle,
    body: buyerBody,
    link: `/account/warranty/${c.id}`,
  });
  if (actor === "admin" && action !== "ship_replacement") {
    const what = { replace: "send a replacement", refund: "refund the buyer", decline: "close the claim" }[action];
    await notify(db, Number(c.seller_user_id), {
      kind: action === "decline" ? "seller_warranty_update" : "seller_warranty_claim",
      title: `Partzit support decided · ${ref}`,
      body: `For ${c.title} (order ${c.order_number}) Partzit support chose to ${what}.${action === "replace" ? " Ship the replacement and enter its tracking number." : ""}${note ? ` Note: ${note}` : ""}`,
      link: `/seller/warranty/${c.id}`,
    });
  }
}

/** Claims nobody answered for REMIND_DAYS: remind the seller once and tell the admins. */
export async function remindOverdueClaims(db: Db): Promise<number> {
  const due = await db.all(
    `SELECT c.id, c.order_id, c.seller_id, s.user_id AS seller_user_id, s.display_name AS seller_name, i.title
     FROM warranty_claims c JOIN sellers s ON s.id = c.seller_id JOIN order_items i ON i.id = c.order_item_id
     WHERE c.status = 'open' AND c.reminded_at IS NULL AND c.created_at < now() - interval '${REMIND_DAYS} days'
     ORDER BY c.id LIMIT 50 FOR UPDATE OF c SKIP LOCKED`,
  );
  const admins = due.length ? await db.all("SELECT id FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id") : [];
  for (const c of due) {
    const ref = claimRef(c.id);
    await notify(db, Number(c.seller_user_id), {
      kind: "seller_warranty_claim",
      title: `Reply needed · ${ref}`,
      body: `A buyer's warranty claim for ${c.title} has waited ${REMIND_DAYS} days. Replace, refund or decline it today.`,
      link: `/seller/warranty/${c.id}`,
    });
    for (const a of admins) {
      await notify(db, Number(a.id), {
        kind: "admin_warranty_overdue",
        title: `Warranty claim unanswered · ${ref}`,
        body: `${c.seller_name} hasn't answered the claim for ${c.title} in ${REMIND_DAYS} days.`,
        link: `/admin/warranty/${c.id}`,
      });
    }
    await db.execute("UPDATE warranty_claims SET reminded_at = ? WHERE id = ?", [utcnow(), c.id]);
  }
  return due.length;
}
