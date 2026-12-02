// Online payments through Razorpay (https://razorpay.com/docs/api/).
//
// Flow:
//   1. Placing an online order creates a Razorpay "order" for the exact amount (createPaymentIntent in
//      commerce.ts stores its id as payments.intent_id, provider 'razorpay').
//   2. The pay page opens Razorpay Checkout for that order. On success the browser posts back
//      razorpay_payment_id + razorpay_signature; the server checks the signature (HMAC with the key
//      secret), makes sure the payment is captured for the right amount, and marks the order paid.
//   3. Razorpay also sends a signed webhook (payment.captured / order.paid), so an order is marked paid
//      even if the buyer closes the page before step 2 finishes.
//   4. Cancelled or returned shipments of a paid order are refunded through the Refunds API.
//
// Configuration (server/.env locally, Secret Manager on Cloud Run):
//   RAZORPAY_KEY_ID          rzp_test_... (test mode) or rzp_live_...; public, also sent to the browser
//   RAZORPAY_KEY_SECRET      secret; signs API calls and checkout signatures
//   RAZORPAY_WEBHOOK_SECRET  the secret typed when creating the webhook in the Razorpay dashboard
// With the key id or secret empty, Razorpay is off and the built-in test gateway is used instead.

import { createHmac, timingSafeEqual } from "node:crypto";
import { ApiError } from "../http.js";

export interface RazorpayOrder { id: string; amount: number; status: string }
export interface RazorpayPayment { id: string; order_id: string | null; status: string; amount: number; method?: string }
export interface RazorpayRefund { id: string; amount: number; status: string }

export interface PaymentGateway {
  readonly name: "razorpay";
  readonly keyId: string;
  /** Checks the browser's success callback: HMAC_SHA256(order_id|payment_id) with the key secret. */
  checkoutSignatureValid(orderId: string, paymentId: string, signature: string): boolean;
  /** Checks a webhook: HMAC_SHA256(raw body) with the webhook secret. False when no webhook secret is set. */
  webhookSignatureValid(rawBody: Buffer, signature: string): boolean;
  createOrder(amountPaise: number, receipt: string, notes: Record<string, string>): Promise<RazorpayOrder>;
  fetchPayment(paymentId: string): Promise<RazorpayPayment>;
  capture(paymentId: string, amountPaise: number): Promise<RazorpayPayment>;
  refund(paymentId: string, amountPaise: number, notes: Record<string, string>): Promise<RazorpayRefund>;
}

const API = "https://api.razorpay.com/v1";

function hmacHex(secret: string, data: string | Buffer): string {
  return createHmac("sha256", secret).update(data).digest("hex");
}

/** Constant-time comparison of two hex signatures. */
function sameSignature(expected: string, given: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(String(given ?? ""), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Raised for any Razorpay API problem; shown to the user as a short "try again" message. */
function gatewayError(detail: string): ApiError {
  console.error(`razorpay: ${detail}`);
  return new ApiError(502, "payment_gateway_error", "We couldn't reach the payment service. Please try again in a moment.");
}

export class RazorpayGateway implements PaymentGateway {
  readonly name = "razorpay" as const;

  constructor(
    readonly keyId: string,
    private readonly keySecret: string,
    private readonly webhookSecret: string | null,
  ) {}

  checkoutSignatureValid(orderId: string, paymentId: string, signature: string): boolean {
    return sameSignature(hmacHex(this.keySecret, `${orderId}|${paymentId}`), signature);
  }

  webhookSignatureValid(rawBody: Buffer, signature: string): boolean {
    if (!this.webhookSecret) return false;
    return sameSignature(hmacHex(this.webhookSecret, rawBody), signature);
  }

  private async call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${API}${path}`, {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString("base64")}`,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw gatewayError(`${method} ${path} network: ${(err as Error).message}`);
    }
    const text = await res.text();
    if (!res.ok) throw gatewayError(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
    return JSON.parse(text) as T;
  }

  createOrder(amountPaise: number, receipt: string, notes: Record<string, string>): Promise<RazorpayOrder> {
    return this.call("POST", "/orders", { amount: amountPaise, currency: "INR", receipt: receipt.slice(0, 40), notes });
  }

  fetchPayment(paymentId: string): Promise<RazorpayPayment> {
    return this.call("GET", `/payments/${encodeURIComponent(paymentId)}`);
  }

  capture(paymentId: string, amountPaise: number): Promise<RazorpayPayment> {
    return this.call("POST", `/payments/${encodeURIComponent(paymentId)}/capture`, { amount: amountPaise, currency: "INR" });
  }

  refund(paymentId: string, amountPaise: number, notes: Record<string, string>): Promise<RazorpayRefund> {
    return this.call("POST", `/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise, speed: "normal", notes });
  }
}

let override: PaymentGateway | null | undefined;

/** Tests swap in a fake gateway (null = Razorpay off); call with undefined to go back to the env. */
export function setPaymentGatewayForTests(gateway: PaymentGateway | null | undefined): void {
  override = gateway;
}

let forceTestGateway = 0;

/** Run `fn` with Razorpay switched off (the test gateway): demo data must never create real Razorpay orders. */
export async function withTestGateway<T>(fn: () => Promise<T>): Promise<T> {
  forceTestGateway += 1;
  try {
    return await fn();
  } finally {
    forceTestGateway -= 1;
  }
}

/** The configured Razorpay gateway, or null when RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not set. */
export function paymentGateway(): PaymentGateway | null {
  if (forceTestGateway > 0) return null;
  if (override !== undefined) return override;
  const keyId = process.env.RAZORPAY_KEY_ID?.trim();
  const keySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) return null;
  if (!/^rzp_(test|live)_[A-Za-z0-9]+$/.test(keyId)) {
    throw new Error("RAZORPAY_KEY_ID must look like rzp_test_... or rzp_live_... (Razorpay dashboard -> API keys)");
  }
  return new RazorpayGateway(keyId, keySecret, process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || null);
}
