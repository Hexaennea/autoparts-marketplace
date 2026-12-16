// Shipping a fulfilment through Shiprocket, cancelling a booking, and applying courier tracking
// updates (from the Shiprocket webhook, the tracking job, or the practice buttons).
//
// Booking takes several Shiprocket calls. Each finished step is saved on the fulfilment, and a
// failure commits what was saved (ApiError `commit`), so pressing "Ship with Shiprocket" again
// continues where it stopped instead of booking (and paying for) a second shipment.

import type { Database, Db, Row } from "../db.js";
import { utcnow } from "../db.js";
import { ApiError, conflict } from "../http.js";
import { ensureCan, transition } from "./commerce.js";
import { courierNotice, returnCourierNotice } from "./notify.js";
import { type CourierStage, type ShippingGateway, courierStage, courierStatusLabel } from "./shiprocket.js";

type Actor = Parameters<typeof transition>[3];

/** Re-throw a failed step so the steps already saved are committed (see ApiError `commit`). */
function keepProgress(err: unknown): never {
  if (err instanceof ApiError) throw new ApiError(err.status, err.code, err.message, { ...err.opts, commit: true });
  throw new ApiError(502, "shiprocket_error", `Shiprocket: ${(err as Error).message}`, { commit: true });
}

/** Pickup location name for a seller's shop in Shiprocket (max 36 characters, letters/digits/dashes). */
export function pickupName(sellerId: number, displayName: string): string {
  const slug = displayName.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
  return `PZ${sellerId}-${slug || "shop"}`;
}

/** Book the courier for a packed fulfilment and mark it shipped. `f` must be locked (FOR UPDATE). */
export async function shipWithShiprocket(db: Db, gateway: ShippingGateway, f: Row, actor: Actor, actorUserId: number): Promise<void> {
  ensureCan(f, "ship");
  if (f.shipping_provider === "manual" && f.tracking_number) {
    throw conflict("This order already has a tracking number.", "already_booked");
  }
  const order = await db.one(
    "SELECT o.*, u.email AS buyer_email FROM orders o JOIN users u ON u.id = o.buyer_id WHERE o.id = ?",
    [f.order_id],
  );
  const seller = await db.one(
    "SELECT s.*, u.email AS seller_email FROM sellers s JOIN users u ON u.id = s.user_id WHERE s.id = ? FOR UPDATE",
    [f.seller_id],
  );
  if (!order || !seller) throw new Error("order or seller missing");
  const items = await db.all(
    `SELECT i.title, i.sku, i.quantity, i.unit_price_paise, i.hsn_code, i.gst_rate_bps,
            p.weight_grams, p.length_cm, p.breadth_cm, p.height_cm
     FROM order_items i JOIN products p ON p.id = i.product_id WHERE i.fulfilment_id = ? ORDER BY i.id`,
    [f.id],
  );
  if (!items.length) throw new Error("fulfilment has no items");

  // 1. The seller's shop as a pickup location (once per seller).
  if (!seller.shiprocket_pickup) {
    const name = pickupName(Number(seller.id), String(seller.display_name));
    try {
      await gateway.addPickup({
        name,
        contact: String(seller.business_name).slice(0, 60),
        email: String(seller.seller_email),
        phone: String(seller.phone).replace(/\D/g, "").slice(-10),
        address: String(seller.address_line),
        city: String(seller.city),
        state: String(seller.state),
        pincode: String(seller.pincode),
      });
    } catch (err) {
      keepProgress(err);
    }
    await db.execute("UPDATE sellers SET shiprocket_pickup = ? WHERE id = ?", [name, seller.id]);
    seller.shiprocket_pickup = name;
  }

  // 2. The Shiprocket order + shipment.
  if (!f.sr_shipment_id) {
    // Box: the biggest item box (several small parts usually go in it) and the total weight.
    const units = items.reduce((n, i) => n + Number(i.quantity), 0);
    const grams = items.reduce((g, i) => g + Number(i.weight_grams) * Number(i.quantity), 0);
    const dims = items.reduce(
      (d, i) => [Math.max(d[0], Number(i.length_cm)), Math.max(d[1], Number(i.breadth_cm)), Math.max(d[2], Number(i.height_cm))],
      [1, 1, 1],
    );
    const ship = order.ship_line2 ? String(order.ship_line2) : "";
    try {
      const created = await gateway.createOrder({
        orderRef: `${order.number}-${f.id}`,
        orderDate: new Date(order.created_at),
        pickupLocation: String(seller.shiprocket_pickup),
        customer: {
          name: String(order.ship_name),
          phone: String(order.ship_phone).replace(/\D/g, "").slice(-10),
          email: String(order.buyer_email),
          line1: String(order.ship_line1),
          line2: [ship, order.ship_landmark ? `Near ${order.ship_landmark}` : ""].filter(Boolean).join(", "),
          city: String(order.ship_city),
          state: String(order.ship_state),
          pincode: String(order.ship_pincode),
        },
        items: items.map((i) => ({
          name: String(i.title).slice(0, 120),
          sku: String(i.sku),
          units: Number(i.quantity),
          priceRupees: Number(i.unit_price_paise) / 100,
          hsn: String(i.hsn_code),
          taxPercent: Number(i.gst_rate_bps) / 100,
        })),
        cod: order.payment_method === "cod",
        subTotalRupees: (Number(f.items_paise) + Number(f.shipping_paise)) / 100,
        shippingRupees: Number(f.shipping_paise) / 100,
        weightKg: Math.max(0.05, Math.round(grams) / 1000),
        lengthCm: dims[0]!,
        breadthCm: dims[1]!,
        heightCm: units > 1 ? Math.min(300, dims[2]! * Math.min(units, 3)) : dims[2]!,
      });
      f.sr_order_id = created.orderId;
      f.sr_shipment_id = created.shipmentId;
    } catch (err) {
      keepProgress(err);
    }
    await db.execute("UPDATE fulfilments SET shipping_provider = 'shiprocket', sr_order_id = ?, sr_shipment_id = ? WHERE id = ?", [
      f.sr_order_id,
      f.sr_shipment_id,
      f.id,
    ]);
  }

  // 3. A courier and AWB (this is the step that charges the wallet).
  let awb = f.shipping_provider === "shiprocket" && f.tracking_number ? String(f.tracking_number) : "";
  let courier = f.carrier ? String(f.carrier) : "";
  if (!awb) {
    try {
      const assigned = await gateway.assignAwb(String(f.sr_shipment_id));
      awb = assigned.awb;
      courier = assigned.courier;
    } catch (err) {
      keepProgress(err);
    }
    await db.execute("UPDATE fulfilments SET shipping_provider = 'shiprocket', tracking_number = ?, carrier = ? WHERE id = ?", [awb, courier, f.id]);
  }

  // 4. Pickup and label. Neither stops the shipment: the seller can retry the label, and Shiprocket
  //    also lets the pickup be scheduled from its panel.
  let pickupNote = "Pickup requested";
  try {
    await gateway.requestPickup(String(f.sr_shipment_id));
  } catch (err) {
    pickupNote = `Pickup not booked yet (${(err as Error).message}). Book it in the Shiprocket panel.`;
  }
  const label = await gateway.label(String(f.sr_shipment_id)).catch(() => null);

  const now = utcnow();
  await transition(db, f, "ship", actor, actorUserId, `${courier} · ${awb} (Shiprocket${gateway.mode === "practice" ? " practice" : ""}). ${pickupNote}.`, {
    shipping_provider: "shiprocket",
    carrier: courier,
    tracking_number: awb.toUpperCase(),
    label_url: label,
    shipped_at: now,
    courier_status: pickupNote === "Pickup requested" ? "PICKUP SCHEDULED" : "AWB ASSIGNED",
    courier_status_at: now,
    courier_checked_at: now,
  });
}

/** Cancel a Shiprocket booking before the courier picks it up; the order goes back to packed. */
export async function cancelShiprocket(db: Db, gateway: ShippingGateway, f: Row, actor: Actor, actorUserId: number): Promise<void> {
  if (f.status !== "shipped" || f.shipping_provider !== "shiprocket" || !f.sr_order_id) {
    throw conflict("Only a Shiprocket booking that hasn't been picked up can be cancelled.", "not_cancellable");
  }
  if (!["booked", "other"].includes(courierStage(String(f.courier_status ?? "")))) {
    throw conflict("The courier already has this parcel, so the booking can't be cancelled here. Contact Shiprocket support.", "already_picked_up");
  }
  await gateway.cancel(String(f.sr_order_id));
  await transition(db, f, "unship", actor, actorUserId, `Shiprocket booking ${f.tracking_number ?? ""} cancelled. The charge goes back to the wallet.`, {
    shipping_provider: "manual",
    carrier: null,
    tracking_number: null,
    sr_order_id: null,
    sr_shipment_id: null,
    label_url: null,
    shipped_at: null,
    courier_status: null,
    courier_status_at: null,
    courier_checked_at: null,
  });
}

/** Mark a fulfilment delivered (seller, admin, or the courier via tracking) and settle COD. */
export async function deliverFulfilment(db: Db, f: Row, actor: Actor, actorUserId: number | null, note: string | null = null): Promise<void> {
  const now = utcnow();
  await transition(db, f, "deliver", actor, actorUserId, note, { delivered_at: now });
  const order = await db.one("SELECT payment_method FROM orders WHERE id = ?", [f.order_id]);
  if (
    order &&
    order.payment_method === "cod" &&
    !(await db.scalar("SELECT 1 FROM fulfilments WHERE order_id = ? AND status IN ('placed','packed','shipped')", [f.order_id]))
  ) {
    await db.execute("UPDATE orders SET payment_status = 'cod_collected', updated_at = ? WHERE id = ?", [now, f.order_id]);
  }
}

/**
 * Apply a courier status to a shipped Shiprocket fulfilment (`f` locked FOR UPDATE). Records the
 * status, tells people about the ones that matter, and marks the order delivered when the courier
 * says so. Returns the stage. Repeats of the same status only refresh the check time.
 */
export async function applyCourierUpdate(db: Db, f: Row, status: string, source: string): Promise<CourierStage> {
  const now = utcnow();
  const clean = status.toUpperCase().replace(/\s+/g, " ").trim().slice(0, 60);
  const stage = courierStage(clean);
  if (!clean || clean === String(f.courier_status ?? "")) {
    await db.execute("UPDATE fulfilments SET courier_checked_at = ? WHERE id = ?", [now, f.id]);
    return stage;
  }
  await db.execute("UPDATE fulfilments SET courier_status = ?, courier_status_at = ?, courier_checked_at = ? WHERE id = ?", [clean, now, now, f.id]);
  f.courier_status = clean;
  if (stage === "delivered" && f.status === "shipped") {
    await deliverFulfilment(db, f, "system", null, `Delivered, as reported by ${f.carrier ?? "the courier"} (${source}).`);
  } else {
    await db.execute(
      "INSERT INTO fulfilment_events (fulfilment_id, status, note, actor_user_id, created_at) VALUES (?, ?, ?, NULL, ?)",
      [f.id, f.status, `Courier: ${courierStatusLabel(clean)}`, now],
    );
    if (stage === "out_for_delivery" || stage === "failed" || stage === "rto") await courierNotice(db, Number(f.id), stage, courierStatusLabel(clean) ?? clean);
  }
  return stage;
}

// ---- return pickup -------------------------------------------------------------------------------------

/** What a courier status means for a return parcel (Shiprocket prefixes some with "RETURN"/"RTO"). */
export function returnStage(status: string): "booked" | "out_for_pickup" | "picked_up" | "in_transit" | "arrived" | "failed" | "cancelled" | "other" {
  const s = status.toUpperCase().replace(/[_-]+/g, " ").trim();
  if (s.includes("UNDELIVERED") || s.includes("FAILED") || s.includes("LOST") || s.includes("DAMAGED") || s.includes("EXCEPTION")) return "failed";
  if (s.includes("DELIVERED")) return "arrived";
  if (s.includes("CANCEL")) return "cancelled";
  if (s.includes("OUT FOR PICKUP")) return "out_for_pickup";
  if (s.includes("PICKED UP") || s === "SHIPPED") return "picked_up";
  if (s.includes("TRANSIT") || s.includes("REACHED") || s.includes("HUB") || s.includes("OUT FOR DELIVERY")) return "in_transit";
  if (s.includes("PICKUP") || s.includes("AWB") || s.includes("MANIFEST") || s.includes("NEW")) return "booked";
  return "other";
}

/**
 * Book a Shiprocket return pickup for a shipment the buyer wants to return (`f` locked FOR UPDATE,
 * status return_requested): the courier collects from the delivery address and brings the parts to
 * the seller shop. Each finished step is saved, so pressing the button again continues.
 */
export async function bookReturnPickup(db: Db, gateway: ShippingGateway, f: Row, actorUserId: number): Promise<void> {
  if (f.status !== "return_requested") throw conflict("A return pickup can be booked only while the return is waiting for a decision.", "not_returnable");
  if (f.return_awb) throw conflict("A return pickup is already booked for this shipment.", "already_booked");
  const order = await db.one("SELECT o.*, u.email AS buyer_email FROM orders o JOIN users u ON u.id = o.buyer_id WHERE o.id = ?", [f.order_id]);
  const seller = await db.one("SELECT s.*, u.email AS seller_email FROM sellers s JOIN users u ON u.id = s.user_id WHERE s.id = ?", [f.seller_id]);
  if (!order || !seller) throw new Error("order or seller missing");
  const items = await db.all(
    `SELECT i.title, i.sku, i.quantity, i.unit_price_paise, i.hsn_code, p.weight_grams, p.length_cm, p.breadth_cm, p.height_cm
     FROM order_items i JOIN products p ON p.id = i.product_id WHERE i.fulfilment_id = ? ORDER BY i.id`,
    [f.id],
  );
  if (!items.length) throw new Error("fulfilment has no items");

  if (!f.return_sr_shipment_id) {
    const units = items.reduce((n, i) => n + Number(i.quantity), 0);
    const grams = items.reduce((g, i) => g + Number(i.weight_grams) * Number(i.quantity), 0);
    const dims = items.reduce(
      (d, i) => [Math.max(d[0], Number(i.length_cm)), Math.max(d[1], Number(i.breadth_cm)), Math.max(d[2], Number(i.height_cm))],
      [1, 1, 1],
    );
    try {
      const created = await gateway.createReturn({
        orderRef: `${order.number}-${f.id}-R`,
        orderDate: new Date(),
        buyer: {
          name: String(order.ship_name),
          phone: String(order.ship_phone).replace(/\D/g, "").slice(-10),
          email: String(order.buyer_email),
          line1: String(order.ship_line1),
          line2: [order.ship_line2 ? String(order.ship_line2) : "", order.ship_landmark ? `Near ${order.ship_landmark}` : ""].filter(Boolean).join(", "),
          city: String(order.ship_city),
          state: String(order.ship_state),
          pincode: String(order.ship_pincode),
        },
        seller: {
          name: String(seller.business_name).slice(0, 60),
          phone: String(seller.phone).replace(/\D/g, "").slice(-10),
          email: String(seller.seller_email),
          address: String(seller.address_line),
          city: String(seller.city),
          state: String(seller.state),
          pincode: String(seller.pincode),
        },
        items: items.map((i) => ({
          name: String(i.title).slice(0, 120),
          sku: String(i.sku),
          units: Number(i.quantity),
          priceRupees: Number(i.unit_price_paise) / 100,
          hsn: String(i.hsn_code),
        })),
        subTotalRupees: Number(f.items_paise) / 100,
        weightKg: Math.max(0.05, Math.round(grams) / 1000),
        lengthCm: dims[0]!,
        breadthCm: dims[1]!,
        heightCm: units > 1 ? Math.min(300, dims[2]! * Math.min(units, 3)) : dims[2]!,
      });
      f.return_sr_order_id = created.orderId;
      f.return_sr_shipment_id = created.shipmentId;
    } catch (err) {
      keepProgress(err);
    }
    await db.execute("UPDATE fulfilments SET return_sr_order_id = ?, return_sr_shipment_id = ? WHERE id = ?", [f.return_sr_order_id, f.return_sr_shipment_id, f.id]);
  }

  let assigned: { awb: string; courier: string };
  try {
    assigned = await gateway.assignAwb(String(f.return_sr_shipment_id), { isReturn: true });
  } catch (err) {
    keepProgress(err);
  }
  let pickupNote = "Pickup requested";
  try {
    await gateway.requestPickup(String(f.return_sr_shipment_id));
  } catch {
    pickupNote = "Pickup not booked yet. Book it in the Shiprocket panel.";
  }
  const now = utcnow();
  const status = pickupNote === "Pickup requested" ? "PICKUP SCHEDULED" : "AWB ASSIGNED";
  await db.execute(
    `UPDATE fulfilments SET return_awb = ?, return_carrier = ?, return_courier_status = ?, return_courier_status_at = ?,
            return_checked_at = ?, return_booked_at = ? WHERE id = ?`,
    [assigned.awb.toUpperCase(), assigned.courier, status, now, now, now, f.id],
  );
  Object.assign(f, { return_awb: assigned.awb.toUpperCase(), return_carrier: assigned.courier, return_courier_status: status, return_booked_at: now });
  await db.execute("INSERT INTO fulfilment_events (fulfilment_id, status, note, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?)", [
    f.id, f.status, `Return pickup booked: ${assigned.courier} · ${assigned.awb} (Shiprocket${gateway.mode === "practice" ? " practice" : ""}). ${pickupNote}.`, actorUserId, now,
  ]);
  await returnCourierNotice(db, Number(f.id), "booked");
}

/** Apply a courier status to a return parcel (`f` locked FOR UPDATE). Returns the stage. */
export async function applyReturnCourierUpdate(db: Db, f: Row, status: string, source: string): Promise<ReturnType<typeof returnStage>> {
  const now = utcnow();
  const clean = status.toUpperCase().replace(/\s+/g, " ").trim().slice(0, 60);
  const stage = returnStage(clean);
  if (!clean || clean === String(f.return_courier_status ?? "")) {
    await db.execute("UPDATE fulfilments SET return_checked_at = ? WHERE id = ?", [now, f.id]);
    return stage;
  }
  const arrived = stage === "arrived" && !f.return_received_at;
  await db.execute(
    "UPDATE fulfilments SET return_courier_status = ?, return_courier_status_at = ?, return_checked_at = ?, return_received_at = COALESCE(return_received_at, ?) WHERE id = ?",
    [clean, now, now, arrived ? now : null, f.id],
  );
  f.return_courier_status = clean;
  if (arrived) f.return_received_at = now;
  await db.execute("INSERT INTO fulfilment_events (fulfilment_id, status, note, actor_user_id, created_at) VALUES (?, ?, ?, NULL, ?)", [
    f.id, f.status, `Return courier: ${courierStatusLabel(clean)} (${source})`, now,
  ]);
  if (arrived) await returnCourierNotice(db, Number(f.id), "arrived");
  else if (stage === "out_for_pickup") await returnCourierNotice(db, Number(f.id), "out_for_pickup");
  else if (stage === "failed") await returnCourierNotice(db, Number(f.id), "failed", courierStatusLabel(clean) ?? clean);
  return stage;
}

/** The return parcel on its way back to the seller, or null when no return pickup was booked. */
export function returnPickupOut(f: Row) {
  if (!f.return_awb) return null;
  return {
    carrier: f.return_carrier ?? null,
    awb: f.return_awb,
    status: courierStatusLabel(f.return_courier_status ?? null),
    status_at: f.return_courier_status_at ?? null,
    booked_at: f.return_booked_at ?? null,
    received_at: f.return_received_at ?? null,
    practice: String(f.return_awb).startsWith("PRACTICE"),
  };
}

/** Shiprocket webhook body (only the fields we use). */
export interface CourierWebhook {
  awb?: string | number;
  current_status?: string;
  shipment_status?: string;
}

/** Handle one Shiprocket tracking webhook. Unknown AWBs are ignored (other channels on the account). */
export async function handleCourierWebhook(database: Database, body: CourierWebhook): Promise<"applied" | "ignored"> {
  const awb = String(body.awb ?? "").trim().toUpperCase();
  const status = String(body.current_status ?? body.shipment_status ?? "").trim();
  if (!awb || !status) return "ignored";
  return database.writer(async (db) => {
    const f = await db.one("SELECT * FROM fulfilments WHERE tracking_number = ? AND shipping_provider = 'shiprocket' FOR UPDATE", [awb]);
    if (f && f.status === "shipped") {
      await applyCourierUpdate(db, f, status, "Shiprocket webhook");
      return "applied";
    }
    const r = await db.one("SELECT * FROM fulfilments WHERE return_awb = ? FOR UPDATE", [awb]);
    if (r && !r.return_received_at) {
      await applyReturnCourierUpdate(db, r, status, "Shiprocket webhook");
      return "applied";
    }
    return "ignored";
  });
}

/**
 * Backup for missed webhooks: ask Shiprocket about open shipments not checked for 3 hours.
 * Live mode only; a handful per pass so a slow Shiprocket never holds up the janitor.
 */
export async function pollCourierTracking(database: Database, gateway: ShippingGateway | null, limit = 15): Promise<number> {
  if (!gateway || gateway.mode !== "live") return 0;
  const due = await database.reader().all(
    `SELECT id, tracking_number FROM fulfilments
     WHERE shipping_provider = 'shiprocket' AND status = 'shipped' AND tracking_number IS NOT NULL
       AND (courier_checked_at IS NULL OR courier_checked_at < now() - interval '3 hours')
     ORDER BY courier_checked_at NULLS FIRST LIMIT ${Number(limit)}`,
  );
  let changed = 0;
  for (const row of due) {
    const update = await gateway.track(String(row.tracking_number)).catch(() => null);
    await database.writer(async (db) => {
      const f = await db.one("SELECT * FROM fulfilments WHERE id = ? FOR UPDATE", [row.id]);
      if (!f || f.status !== "shipped") return;
      if (!update) {
        await db.execute("UPDATE fulfilments SET courier_checked_at = ? WHERE id = ?", [utcnow(), f.id]);
        return;
      }
      const before = f.courier_status;
      await applyCourierUpdate(db, f, update.status, "tracking check");
      if (before !== f.courier_status) changed++;
    });
  }
  // Return parcels on their way back to the seller.
  const returns = await database.reader().all(
    `SELECT id, return_awb FROM fulfilments
     WHERE return_awb IS NOT NULL AND return_received_at IS NULL AND status = 'return_requested'
       AND (return_checked_at IS NULL OR return_checked_at < now() - interval '3 hours')
     ORDER BY return_checked_at NULLS FIRST LIMIT ${Number(limit)}`,
  );
  for (const row of returns) {
    const update = await gateway.track(String(row.return_awb)).catch(() => null);
    await database.writer(async (db) => {
      const f = await db.one("SELECT * FROM fulfilments WHERE id = ? FOR UPDATE", [row.id]);
      if (!f || f.return_received_at) return;
      if (!update) {
        await db.execute("UPDATE fulfilments SET return_checked_at = ? WHERE id = ?", [utcnow(), f.id]);
        return;
      }
      const before = f.return_courier_status;
      await applyReturnCourierUpdate(db, f, update.status, "tracking check");
      if (before !== f.return_courier_status) changed++;
    });
  }
  return changed;
}
