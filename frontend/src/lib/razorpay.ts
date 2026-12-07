// Razorpay Checkout (https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/).
// The script is loaded only on the pay page. The server creates the Razorpay order and verifies the
// result; the browser only opens the payment window and passes back what Razorpay returns.

export interface RazorpaySuccess {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayFailure {
  error?: { description?: string; reason?: string };
}

interface RazorpayInstance {
  open(): void;
  on(event: "payment.failed", handler: (r: RazorpayFailure) => void): void;
}

type RazorpayConstructor = new (options: Record<string, unknown>) => RazorpayInstance;

const SCRIPT = "https://checkout.razorpay.com/v1/checkout.js";
let loading: Promise<RazorpayConstructor> | null = null;

/** Load checkout.js once; rejects if it can't be reached (offline, blocked). */
export function loadRazorpay(): Promise<RazorpayConstructor> {
  const existing = (window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay;
  if (existing) return Promise.resolve(existing);
  if (!loading) {
    loading = new Promise<RazorpayConstructor>((resolve, reject) => {
      const s = document.createElement("script");
      s.src = SCRIPT;
      s.async = true;
      s.onload = () => {
        const ctor = (window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay;
        if (ctor) resolve(ctor);
        else reject(new Error("Razorpay didn't load."));
      };
      s.onerror = () => { loading = null; reject(new Error("Couldn't load the payment window. Check your connection and try again.")); };
      document.head.appendChild(s);
    });
  }
  return loading;
}

export interface CheckoutOptions {
  keyId: string;
  rzpOrderId: string;
  amountPaise: number;
  shopName: string;
  description: string;
  prefill: { name?: string; contact?: string; email?: string };
  onSuccess: (r: RazorpaySuccess) => void;
  onFailure: (message: string) => void;
  onClose: () => void;
}

/** Open the Razorpay payment window for an order the server already created. */
export async function openRazorpay(o: CheckoutOptions): Promise<void> {
  const Razorpay = await loadRazorpay();
  const rzp = new Razorpay({
    key: o.keyId,
    order_id: o.rzpOrderId,
    amount: o.amountPaise,
    currency: "INR",
    name: o.shopName,
    description: o.description,
    prefill: o.prefill,
    theme: { color: "#1e3a8a" },
    handler: o.onSuccess,
    modal: { ondismiss: o.onClose, confirm_close: true },
  });
  rzp.on("payment.failed", (r) => o.onFailure(r.error?.description || "The payment didn't go through."));
  rzp.open();
}
