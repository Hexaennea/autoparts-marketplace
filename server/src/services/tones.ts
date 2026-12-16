// Notification sounds: every notification kind belongs to one of five tone groups. The group picks
// the sound in the Android app (one notification channel per group, files in res/raw/tone_<group>.wav)
// and in the browser (frontend/public/tone-<group>.wav, played while the site is open).
// Keep the group names in step with frontend/src/lib/push.ts (TONES).

export type ToneGroup = "new_order" | "update" | "alert" | "approval" | "admin";

export const TONE_GROUPS: readonly ToneGroup[] = ["new_order", "update", "alert", "approval", "admin"];

const BY_KIND: Record<string, ToneGroup> = {
  // A new order: the one a seller must never miss.
  seller_new_order: "new_order",
  order_placed: "new_order",
  // Progress on an order.
  order_shipped: "update",
  order_delivered: "update",
  seller_order_updated: "update",
  return_accepted: "update",
  order_out_for_delivery: "update",
  order_refund_due: "update",
  order_refund_sent: "update",
  return_pickup_booked: "update",
  return_pickup_today: "update",
  warranty_update: "update",
  seller_warranty_update: "update",
  // Something went wrong or needs action.
  order_cancelled: "alert",
  seller_order_cancelled: "alert",
  seller_return_requested: "alert",
  return_declined: "alert",
  seller_delivery_problem: "alert",
  seller_return_arrived: "alert",
  seller_return_problem: "alert",
  seller_warranty_claim: "alert",
  seller_deposit_owed: "alert",
  seller_deposit_used: "alert",
  warranty_declined: "alert",
  seller_low_stock: "alert",
  seller_out_of_stock: "alert",
  seller_listing_rejected: "alert",
  seller_listing_removed: "alert",
  seller_rejected: "alert",
  seller_suspended: "alert",
  mechanic_rejected: "alert",
  mechanic_suspended: "alert",
  // Good news about an account or listing.
  seller_listing_approved: "approval",
  seller_approved: "approval",
  seller_reinstated: "approval",
  mechanic_approved: "approval",
  mechanic_tier_changed: "approval",
  mechanic_reinstated: "approval",
};

/** The tone group for a notification kind. admin_* kinds share the admin tone; anything unknown is an update. */
export function toneFor(kind: string): ToneGroup {
  if (kind.startsWith("admin_")) return "admin";
  return BY_KIND[kind] ?? "update";
}
