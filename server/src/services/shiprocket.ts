// Courier booking through Shiprocket (https://apiv2.shiprocket.in/v1/external).
//
// One Partzit Shiprocket account ships for every seller: each seller's shop is a pickup location in
// it, and charges come out of the Partzit Shiprocket wallet.
//
// Modes:
// * live      SHIPROCKET_EMAIL + SHIPROCKET_PASSWORD are set (an API user from Shiprocket ->
//             Settings -> API). Real shipments: assigning an AWB charges the wallet.
// * practice  no credentials, outside production. Nothing is sent to Shiprocket: bookings get fake
//             ids and an AWB starting "PRACTICE", so the whole flow (ship, label, tracking, delivery)
//             can be tried for free. Shiprocket itself has no test mode.
// * off       no credentials in production: the Shiprocket button is hidden.

import { randomInt } from "node:crypto";
import { ApiError } from "../http.js";

const BASE = "https://apiv2.shiprocket.in/v1/external";
const TIMEOUT_MS = 20_000;

export type ShippingMode = "live" | "practice";

export interface PickupAddress {
  /** Pickup location name in Shiprocket (unique per shop). */
  name: string;
  contact: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
}

export interface ShipmentRequest {
  /** Our reference, unique per shipment: order number + fulfilment id. */
  orderRef: string;
  orderDate: Date;
  pickupLocation: string;
  customer: { name: string; phone: string; email: string; line1: string; line2: string; city: string; state: string; pincode: string };
  items: { name: string; sku: string; units: number; priceRupees: number; hsn: string; taxPercent: number }[];
  cod: boolean;
  subTotalRupees: number;
  shippingRupees: number;
  weightKg: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
}

/** A return: the courier collects from the buyer and brings the parcel to the seller shop. */
export interface ReturnRequest {
  /** Our reference, unique per return: order number + fulfilment id + "R". */
  orderRef: string;
  orderDate: Date;
  buyer: { name: string; phone: string; email: string; line1: string; line2: string; city: string; state: string; pincode: string };
  seller: { name: string; phone: string; email: string; address: string; city: string; state: string; pincode: string };
  items: { name: string; sku: string; units: number; priceRupees: number; hsn: string }[];
  subTotalRupees: number;
  weightKg: number;
  lengthCm: number;
  breadthCm: number;
  heightCm: number;
}

export interface TrackingUpdate {
  /** Shiprocket status text in capitals, e.g. "PICKED UP", "OUT FOR DELIVERY", "DELIVERED". */
  status: string;
  at: string | null;
}

export interface ShippingGateway {
  readonly mode: ShippingMode;
  addPickup(p: PickupAddress): Promise<void>;
  createOrder(r: ShipmentRequest): Promise<{ orderId: string; shipmentId: string }>;
  createReturn(r: ReturnRequest): Promise<{ orderId: string; shipmentId: string }>;
  assignAwb(shipmentId: string, opts?: { isReturn?: boolean }): Promise<{ awb: string; courier: string }>;
  requestPickup(shipmentId: string): Promise<void>;
  label(shipmentId: string): Promise<string | null>;
  cancel(orderId: string): Promise<void>;
  track(awb: string): Promise<TrackingUpdate | null>;
}

/** A Shiprocket call that failed; `message` is safe to show to the seller. */
export class ShiprocketError extends ApiError {
  constructor(message: string) {
    super(502, "shiprocket_error", `Shiprocket: ${message}`);
  }
}

// ---- live --------------------------------------------------------------------------------------------

class LiveShiprocket implements ShippingGateway {
  readonly mode = "live" as const;
  private token: string | null = null;
  private tokenUntil = 0;

  constructor(private readonly email: string, private readonly password: string) {}

  private async login(): Promise<string> {
    if (this.token && Date.now() < this.tokenUntil) return this.token;
    const res = await this.raw("POST", "/auth/login", { email: this.email, password: this.password }, null);
    const token = typeof res.token === "string" ? res.token : "";
    if (!token) throw new ShiprocketError("sign-in failed. Check SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD (the API user).");
    this.token = token;
    this.tokenUntil = Date.now() + 8 * 24 * 3600_000; // tokens last 10 days; renew early
    return token;
  }

  private async raw(method: string, path: string, body: unknown, token: string | null): Promise<any> {
    let res: Response;
    try {
      res = await fetch(BASE + path, {
        method,
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new ShiprocketError("couldn't reach Shiprocket. Try again in a minute.");
    }
    const text = await res.text();
    let data: any = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 200) }; }
    if (res.status === 401 && token) {
      this.token = null; // expired: the caller retries once with a fresh token
      throw Object.assign(new ShiprocketError("session expired"), { expired: true });
    }
    if (!res.ok) throw new ShiprocketError(errorText(data) || `request failed (${res.status})`);
    return data;
  }

  private async call(method: string, path: string, body?: unknown): Promise<any> {
    try {
      return await this.raw(method, path, body, await this.login());
    } catch (err) {
      if ((err as { expired?: boolean }).expired) return this.raw(method, path, body, await this.login());
      throw err;
    }
  }

  async addPickup(p: PickupAddress): Promise<void> {
    try {
      await this.call("POST", "/settings/company/addpickup", {
        pickup_location: p.name, name: p.contact, email: p.email, phone: p.phone,
        address: p.address, address_2: "", city: p.city, state: p.state, country: "India", pin_code: p.pincode,
      });
    } catch (err) {
      // Already registered (an earlier attempt, or added by hand in the Shiprocket panel): fine.
      if (/already|exist/i.test((err as Error).message)) return;
      throw err;
    }
  }

  async createOrder(r: ShipmentRequest): Promise<{ orderId: string; shipmentId: string }> {
    const d = await this.call("POST", "/orders/create/adhoc", {
      order_id: r.orderRef,
      order_date: shiprocketDate(r.orderDate),
      pickup_location: r.pickupLocation,
      billing_customer_name: r.customer.name,
      billing_last_name: "",
      billing_address: r.customer.line1,
      billing_address_2: r.customer.line2,
      billing_city: r.customer.city,
      billing_pincode: r.customer.pincode,
      billing_state: r.customer.state,
      billing_country: "India",
      billing_email: r.customer.email,
      billing_phone: r.customer.phone,
      shipping_is_billing: true,
      order_items: r.items.map((i) => ({ name: i.name, sku: i.sku, units: i.units, selling_price: i.priceRupees, hsn: i.hsn, tax: i.taxPercent })),
      payment_method: r.cod ? "COD" : "Prepaid",
      shipping_charges: r.shippingRupees,
      sub_total: r.subTotalRupees,
      length: r.lengthCm,
      breadth: r.breadthCm,
      height: r.heightCm,
      weight: r.weightKg,
    });
    if (!d.order_id || !d.shipment_id) throw new ShiprocketError(errorText(d) || "the order wasn't created.");
    return { orderId: String(d.order_id), shipmentId: String(d.shipment_id) };
  }

  async createReturn(r: ReturnRequest): Promise<{ orderId: string; shipmentId: string }> {
    const d = await this.call("POST", "/orders/create/return", {
      order_id: r.orderRef,
      order_date: shiprocketDate(r.orderDate),
      pickup_customer_name: r.buyer.name,
      pickup_last_name: "",
      pickup_address: r.buyer.line1,
      pickup_address_2: r.buyer.line2,
      pickup_city: r.buyer.city,
      pickup_state: r.buyer.state,
      pickup_country: "India",
      pickup_pincode: r.buyer.pincode,
      pickup_email: r.buyer.email,
      pickup_phone: r.buyer.phone,
      shipping_customer_name: r.seller.name,
      shipping_last_name: "",
      shipping_address: r.seller.address,
      shipping_address_2: "",
      shipping_city: r.seller.city,
      shipping_state: r.seller.state,
      shipping_country: "India",
      shipping_pincode: r.seller.pincode,
      shipping_email: r.seller.email,
      shipping_phone: r.seller.phone,
      order_items: r.items.map((i) => ({ name: i.name, sku: i.sku, units: i.units, selling_price: i.priceRupees, discount: 0, hsn: i.hsn, qc_enable: false })),
      payment_method: "PREPAID",
      total_discount: 0,
      sub_total: r.subTotalRupees,
      length: r.lengthCm,
      breadth: r.breadthCm,
      height: r.heightCm,
      weight: r.weightKg,
    });
    if (!d.order_id || !d.shipment_id) throw new ShiprocketError(errorText(d) || "the return order wasn't created.");
    return { orderId: String(d.order_id), shipmentId: String(d.shipment_id) };
  }

  async assignAwb(shipmentId: string, opts: { isReturn?: boolean } = {}): Promise<{ awb: string; courier: string }> {
    const d = await this.call("POST", "/courier/assign/awb", { shipment_id: shipmentId, ...(opts.isReturn ? { is_return: 1 } : {}) });
    const data = d?.response?.data ?? {};
    if (d.awb_assign_status !== 1 || !data.awb_code) {
      throw new ShiprocketError(errorText(data) || errorText(d) || "no courier could take this parcel. Check the wallet balance and the pincode.");
    }
    return { awb: String(data.awb_code), courier: String(data.courier_name ?? "Courier") };
  }

  async requestPickup(shipmentId: string): Promise<void> {
    await this.call("POST", "/courier/generate/pickup", { shipment_id: [shipmentId] });
  }

  async label(shipmentId: string): Promise<string | null> {
    const d = await this.call("POST", "/courier/generate/label", { shipment_id: [shipmentId] });
    return typeof d.label_url === "string" && d.label_url ? d.label_url : null;
  }

  async cancel(orderId: string): Promise<void> {
    await this.call("POST", "/orders/cancel", { ids: [Number(orderId)] });
  }

  async track(awb: string): Promise<TrackingUpdate | null> {
    const d = await this.call("GET", `/courier/track/awb/${encodeURIComponent(awb)}`);
    const t = d?.tracking_data;
    const status = t?.shipment_track?.[0]?.current_status ?? t?.shipment_track_activities?.[0]?.["sr-status-label"];
    if (!status) return null;
    return { status: String(status).toUpperCase(), at: t?.shipment_track_activities?.[0]?.date ?? null };
  }
}

// ---- practice ----------------------------------------------------------------------------------------

class PracticeShiprocket implements ShippingGateway {
  readonly mode = "practice" as const;
  async addPickup(): Promise<void> {}
  async createOrder(): Promise<{ orderId: string; shipmentId: string }> {
    return { orderId: `P${randomInt(10 ** 8)}`, shipmentId: `P${randomInt(10 ** 8)}` };
  }
  async createReturn(): Promise<{ orderId: string; shipmentId: string }> {
    return { orderId: `P${randomInt(10 ** 8)}`, shipmentId: `P${randomInt(10 ** 8)}` };
  }
  async assignAwb(_shipmentId?: string, opts: { isReturn?: boolean } = {}): Promise<{ awb: string; courier: string }> {
    return { awb: `PRACTICE${opts.isReturn ? "R" : ""}${String(randomInt(10 ** 8)).padStart(8, "0")}`, courier: "Practice Courier" };
  }
  async requestPickup(): Promise<void> {}
  async label(): Promise<string | null> {
    return null; // the site draws a practice label itself
  }
  async cancel(): Promise<void> {}
  async track(): Promise<TrackingUpdate | null> {
    return null; // practice shipments move only when the seller presses the practice buttons
  }
}

// ---- helpers -----------------------------------------------------------------------------------------

let override: ShippingGateway | null | undefined;
let live: LiveShiprocket | null = null;

/** Tests swap in their own gateway (or null for "off"); undefined restores the normal choice. */
export function setShippingGatewayForTests(g: ShippingGateway | null | undefined): void {
  override = g;
}

/** The Shiprocket gateway for this server, or null when Shiprocket isn't available. */
export function shippingGateway(production: boolean): ShippingGateway | null {
  if (override !== undefined) return override;
  const email = process.env.SHIPROCKET_EMAIL?.trim();
  const password = process.env.SHIPROCKET_PASSWORD?.trim();
  if (email && password) {
    if (!live || (live as unknown as { email: string }).email !== email) live = new LiveShiprocket(email, password);
    return live;
  }
  return production ? null : new PracticeShiprocket();
}

/** Shiprocket wants "YYYY-MM-DD HH:mm" (India time). */
function shiprocketDate(d: Date): string {
  const ist = new Date(d.getTime() + 330 * 60_000);
  return ist.toISOString().slice(0, 16).replace("T", " ");
}

/** The most useful error text out of a Shiprocket reply (it varies by endpoint). */
function errorText(d: any): string {
  if (!d || typeof d !== "object") return "";
  if (d.errors && typeof d.errors === "object") {
    const first = Object.values(d.errors).flat()[0];
    if (first) return String(first);
  }
  return typeof d.message === "string" ? d.message : "";
}

// ---- courier status ----------------------------------------------------------------------------------

/** What a Shiprocket status means for our order. */
export type CourierStage = "booked" | "picked_up" | "in_transit" | "out_for_delivery" | "delivered" | "failed" | "rto" | "cancelled" | "other";

export function courierStage(status: string): CourierStage {
  const s = status.toUpperCase().replace(/[_-]+/g, " ").trim();
  if (s === "DELIVERED") return "delivered";
  if (s.startsWith("RTO")) return "rto";
  if (s.includes("CANCEL")) return "cancelled";
  if (s.includes("OUT FOR DELIVERY")) return "out_for_delivery";
  if (s.includes("UNDELIVERED") || s.includes("FAILED") || s.includes("LOST") || s.includes("DAMAGED")) return "failed";
  if (s.includes("PICKED UP") || s === "SHIPPED") return "picked_up";
  if (s.includes("TRANSIT") || s.includes("REACHED") || s.includes("DESTINATION") || s.includes("HUB")) return "in_transit";
  if (s.includes("PICKUP") || s.includes("AWB") || s.includes("MANIFEST") || s.includes("NEW")) return "booked";
  return "other";
}

/** Short status line for people, e.g. "Out for delivery". */
export function courierStatusLabel(status: string | null): string | null {
  if (!status) return null;
  const t = status.toLowerCase().replace(/[_-]+/g, " ").trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : null;
}
