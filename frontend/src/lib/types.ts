// API contract types (mirrors backend payloads).

export type Role = "buyer" | "seller" | "admin";
export type KycStatus = "pending" | "approved" | "rejected" | "suspended";

export interface User {
  id: number;
  email: string;
  full_name: string;
  phone: string | null;
  role: Role;
  /** Admins only: may manage other admin accounts. */
  is_super_admin?: boolean;
  /** Someone else chose this password; the admin portal asks for a new one first. */
  must_change_password?: boolean;
  /** Set when this account belongs to a garage (see /mechanic). Trade prices apply once approved. */
  mechanic?: { id: number; status: "pending" | "approved" | "rejected" | "suspended"; tier: 1 | 2; garage_name: string } | null;
  created_at: string;
  seller: { id: number; status: KycStatus; display_name: string; note: string | null } | null;
}

export interface Session {
  user: User | null;
  csrf: string;
}

export interface Make { id: number; name: string; slug: string; model_count: number }
export interface Model { id: number; name: string; slug: string; body_type: string; year_from: number; year_to: number | null }

export interface Variant {
  id: number;
  code: string;
  name: string;
  generation: string | null;
  year_from: number;
  year_to: number | null;
  years: string;
  fuel: string;
  fuel_label: string;
  transmission: string;
  transmission_label: string;
  engine_cc: number | null;
  engine_code: string | null;
  model_id: number;
  model: string;
  body_type: string;
  make_id: number;
  make: string;
  label: string;
  is_active: boolean;
  part_count?: number;
  fitment_count?: number;
}

/** The buyer's selected car: a variant plus the model year they own. */
export interface Vehicle {
  variant: Variant;
  year: number;
}

export interface Category {
  id: number;
  parent_id: number | null;
  name: string;
  slug: string;
  icon: string;
  position: number;
  is_active: boolean;
  /** Picture uploaded by an admin for the home page tile; null = the built-in drawing. */
  image: string | null;
  product_count: number;
  total_count: number;
  children: Category[];
}

export interface Brand { id: number; name: string; slug: string; is_oem: boolean; is_active?: boolean; product_count?: number }

export interface ProductCard {
  id: number;
  slug: string;
  title: string;
  part_number: string;
  condition: "new" | "oem_genuine";
  price_paise: number;
  mrp_paise: number;
  in_stock: boolean;
  low_stock: boolean;
  /** Exact count, sent only when low (for "Only N left"). */
  stock_left?: number | null;
  rating_avg: number;
  rating_count: number;
  is_universal: boolean;
  warranty_months: number;
  brand: string;
  brand_is_oem: boolean;
  category: string;
  category_slug: string;
  seller: { id: number; name: string; city: string };
  image: string | null;
  fits: boolean | null;
  /** Approved mechanics: what they pay per unit after the trade discount (null for everyone else). */
  trade_price_paise?: number | null;
}

export interface FitmentGroup { make: string; model: string; model_id: number; variants: Variant[] }

export interface ProductDetail {
  id: number;
  sku: string;
  slug: string;
  title: string;
  description: string;
  part_number: string;
  condition: "new" | "oem_genuine";
  price_paise: number;
  mrp_paise: number;
  /** Approved mechanics: their per-unit trade price and discount (null for everyone else). */
  trade_price_paise?: number | null;
  trade_discount_bps?: number | null;
  stock: number;
  in_stock: boolean;
  low_stock?: boolean;
  gst_rate_bps: number;
  hsn_code: string;
  warranty_months: number;
  weight_grams: number;
  is_universal: boolean;
  status: string;
  rating_avg: number;
  rating_count: number;
  rating_distribution: Record<string, number>;
  sold_count: number;
  brand: { name: string; slug: string; is_oem: boolean };
  category: { name: string; slug: string; parent: { name: string; slug: string } | null };
  seller: { id: number; name: string; city: string; state: string; rating_avg: number; rating_count: number; since: string };
  images: { id: number; url: string; thumb: string; width: number; height: number }[];
  specs: { label: string; value: string }[];
  part_numbers: { number: string; kind: "primary" | "oem" | "cross" }[];
  fitment: FitmentGroup[];
  fitment_count: number;
  vehicle: Variant | null;
  fits: boolean | null;
  other_sellers: ProductCard[];
  related: ProductCard[];
}

export interface Review {
  id: number;
  rating: number;
  title: string;
  body: string;
  vehicle_label: string | null;
  created_at: string;
  /** When the order this review is about was placed (a buyer can review each order of a part). */
  purchased_at: string | null;
  author: string;
  verified: boolean;
}

export interface Paged<T> { items: T[]; total: number; page: number; per_page: number; pages: number }

export interface SearchResult extends Paged<ProductCard> {
  facets: {
    brands: { slug: string; name: string; is_oem: boolean; count: number }[];
    categories: { slug: string; name: string; count: number }[];
    price: { min: number | null; max: number | null };
  };
  relaxed: boolean;
  vehicle: Variant | null;
  detected_model: { id: number; name: string; make: string } | null;
}

export interface CartLine {
  product_id: number;
  title: string;
  slug: string;
  brand: string;
  part_number: string;
  price_paise: number;
  /** The price before a mechanic's trade discount (same as price_paise for everyone else). */
  list_price_paise?: number;
  mrp_paise: number;
  quantity: number;
  max_quantity: number;
  line_total_paise: number;
  image: string | null;
}

export interface Quote {
  groups: {
    seller: { id: number; name: string };
    items_paise: number;
    shipping_paise: number;
    free_shipping_remaining_paise: number;
    /** Parts plus this seller's delivery charge. */
    subtotal_paise?: number;
    item_count?: number;
    lines: CartLine[];
  }[];
  issues: { product_id: number; code: string; message: string; title: string | null; available?: number }[];
  summary: { items_paise: number; shipping_paise: number; total_paise: number; gst_paise: number; savings_paise: number; item_count: number; mechanic_discount_paise?: number;
    /** MRP less the list price only (the trade discount is mechanic_discount_paise). */
    mrp_savings_paise?: number };
  /** Set for an approved mechanic: prices in the quote already include the tier discount. */
  mechanic?: { tier: 1 | 2; discount_bps: number } | null;
  rules: { free_shipping_threshold_paise: number; shipping_fee_paise: number; return_window_days?: number };
}

export interface Address {
  id: number;
  full_name: string;
  phone: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
  is_default: boolean;
}

export type FulfilmentStatus =
  | "pending_payment" | "placed" | "packed" | "shipped" | "delivered" | "cancelled" | "return_requested" | "returned";

export interface OrderItem {
  id: number;
  product_id: number;
  title: string;
  brand: string;
  part_number: string;
  sku: string;
  unit_price_paise: number;
  /** The price before the mechanic trade discount; null when the line had none. */
  list_price_paise?: number | null;
  quantity: number;
  line_total_paise: number;
  gst_rate_bps: number;
  hsn_code: string;
  image: string | null;
  /** Buyer order pages only: this buyer already reviewed the part (one review per part). */
  reviewed?: boolean;
  /** Warranty promised at sale, its last day (after delivery) and the latest claim. */
  warranty_months?: number;
  warranty_until?: string | null;
  warranty_claim?: { id: number; ref: string; status: WarrantyStatus; label: string } | null;
  can_claim_warranty?: boolean;
}

export type WarrantyStatus = "open" | "replacing" | "replaced" | "refunded" | "declined" | "escalated" | "closed";

export interface WarrantyClaim {
  id: number; ref: string; status: WarrantyStatus; status_label: string; decided_by: "seller" | "admin" | null;
  order: { id: number; number: string; payment_method: string };
  item: { id: number; title: string; brand: string; part_number: string; sku: string; product_id: number; unit_price_paise: number; image: string | null };
  quantity: number; claim_value_paise: number; warranty_months: number; delivered_at: string | null; warranty_until: string | null;
  problem: string; photos: { url: string; thumb: string }[];
  seller: { id: number; name: string }; seller_note: string | null; escalation_reason: string | null; admin_note: string | null;
  refund_paise: number; refund_reference: string | null; replacement: { carrier: string; tracking_number: string } | null;
  created_at: string; responded_at: string | null; resolved_at: string | null;
  buyer?: { name: string; phone: string | null; email?: string }; overdue?: boolean; seller_phone?: string;
  payout?: { paid: boolean; hold_note: string | null }; can_escalate?: boolean; actions: string[];
}

export interface Fulfilment {
  id: number;
  status: FulfilmentStatus;
  status_label: string;
  seller: { id: number; name: string | null };
  items_paise: number;
  shipping_paise: number;
  /** Parts plus delivery for this shipment. */
  subtotal_paise?: number;
  item_count?: number;
  carrier: string | null;
  tracking_number: string | null;
  cancel_reason: string | null;
  return_reason: string | null;
  refund_paise: number;
  /** Cash on delivery return: owed back to the buyer by UPI, and when it was sent. */
  refund_due_paise?: number;
  refund_upi?: string | null;
  refund_reference?: string | null;
  refund_paid_at?: string | null;
  /** Shiprocket return pickup: the courier collecting the parts from the buyer. */
  return_pickup?: { carrier: string | null; awb: string; status: string | null; status_at: string | null; booked_at: string | null; received_at: string | null; practice: boolean } | null;
  shipped_at: string | null;
  delivered_at: string | null;
  invoice_number: string | null;
  items: OrderItem[];
  events: { status: string; note: string | null; created_at: string; label: string }[];
  can_cancel?: boolean;
  can_return?: boolean;
  commission_paise?: number;
  tcs_paise?: number;
  payout_id?: number | null;
}

export interface Order {
  id: number;
  number: string;
  created_at: string;
  payment_method: "cod" | "online";
  payment_status: string;
  items_paise: number;
  shipping_paise: number;
  total_paise: number;
  /** Refunded for cancelled or returned shipments, and the total less that. */
  refunded_paise?: number;
  net_paid_paise?: number;
  item_count?: number;
  shipment_count?: number;
  gst_paise: number;
  /** A mechanic's order: their tier and what the trade discount took off. */
  mechanic_tier?: 1 | 2 | null;
  mechanic_discount_paise?: number;
  vehicle_label: string | null;
  address: Omit<Address, "id" | "is_default">;
  /** While an online payment is owed. provider "razorpay": intent_id is the Razorpay order id, key_id the public key. */
  payment: { intent_id: string; status: string; provider: string; key_id?: string | null } | null;
  fulfilments: Fulfilment[];
  buyer?: { id: number; email: string; name: string };
  payments?: { provider: string; intent_id: string; amount_paise: number; status: string; created_at: string }[];
}

export interface GarageEntry { id: number; year: number; nickname: string | null; variant: Variant; label: string }

export type { ThemeName, ThemeSettings } from "./theme";
export interface AppConfig { app_name: string; demo_mode: boolean; payments_test_mode: boolean; max_addresses: number; google_sign_in?: boolean;
  /** Shop rules quoted on the storefront. */
  return_window_days?: number; free_shipping_threshold_paise?: number; theme: import("./theme").ThemeSettings }

export interface AppNotification {
  id: number;
  kind: string;
  /** Sound group for this notification (server tones.ts). */
  tone?: string;
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  created_at: string;
}
