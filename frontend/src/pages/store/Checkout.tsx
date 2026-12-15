import { useEffect, useMemo, useRef, useState } from "react";
import { LuBanknote, LuCircleCheck, LuCreditCard, LuFlaskConical, LuLock, LuMapPin, LuPlus } from "react-icons/lu";
import { api, ApiError, errorMessage } from "../../lib/api";
import { openRazorpay } from "../../lib/razorpay";
import { rupees } from "../../lib/format";
import { invalidate, useQuery } from "../../lib/query";
import { Link, Redirect, useRouter } from "../../lib/router";
import type { Address, Order } from "../../lib/types";
import { useCart, useConfig, useToast, useVehicle } from "../../state/app";
import { SummaryRows } from "../../ui/commerce";
import { Alert, Button, Dialog, ErrorState, Skeleton, SkeletonCards, SkeletonDetail } from "../../ui/core";
import { AddressForm } from "./AddressForm";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function newKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function CheckoutPage() {
  const { quote, reload } = useCart();
  const { vehicle } = useVehicle();
  const toast = useToast();
  const { navigate } = useRouter();
  const addresses = useQuery<Address[]>("/api/me/addresses");
  const { max_addresses, return_window_days } = useConfig();
  const atLimit = (addresses.data?.length ?? 0) >= max_addresses;
  const [addressId, setAddressId] = useState<number | null>(null);
  const [method, setMethod] = useState<"cod" | "online">("cod");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One idempotency key per checkout visit: a double-click or retry can't create two orders.
  const key = useMemo(newKey, []);
  const placed = useRef(false);

  useEffect(() => {
    if (addressId === null && addresses.data?.length) setAddressId((addresses.data.find((a) => a.is_default) ?? addresses.data[0]!).id);
  }, [addresses.data, addressId]);

  // An empty cart sends the shopper back to it, except right after placing an order: the cart
  // empties then too, and that redirect must not beat the move to the payment / order page
  // (page changes are animated, so they no longer happen instantly).
  if (quote && quote.groups.length === 0 && !placed.current) return <Redirect to="/cart" />;

  const place = async () => {
    if (!addressId) { setError("Choose a delivery address."); return; }
    setBusy(true);
    setError(null);
    try {
      const order = await api.post<Order>("/api/orders", {
        address_id: addressId, payment_method: method, idempotency_key: key,
        vehicle_label: vehicle ? `${vehicle.variant.make} ${vehicle.variant.model} ${vehicle.variant.name} (${vehicle.year})` : undefined,
      });
      placed.current = true;
      invalidate("/api/orders");
      await reload();
      if (order.payment) navigate(`/orders/${order.id}/pay`, { replace: true });
      else { toast(`Order ${order.number} placed.`); navigate(`/orders/${order.id}?placed=1`, { replace: true }); }
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiError && err.code === "cart_changed") await reload();
    } finally {
      setBusy(false);
    }
  };

  const s = quote?.summary;
  // MRP less the list price only (the trade discount has its own row above).
  const mrpSaving = s ? s.mrp_savings_paise ?? Math.max(0, s.savings_paise - (s.mechanic_discount_paise ?? 0)) : 0;
  return (
    <div className="container page">
      <h1 className="page__title">Checkout</h1>
      <div className="cart-layout">
        <div className="stack" style={{ "--gap": "16px" }}>
          <section className="card">
            <header className="card__head"><h2><span className="step-n">1</span> Delivery address</h2>{atLimit
              ? <Link to="/account?tab=addresses" className="small">Manage addresses</Link>
              : <Button size="sm" icon={LuPlus} onClick={() => setAdding(true)}>Add address</Button>}</header>
            <div className="card__body">
              {addresses.loading && <SkeletonCards count={2} grid />}
              {addresses.error && <ErrorState message={addresses.error.message} onRetry={addresses.reload} />}
              {addresses.data?.length === 0 && (
                <div className="stack">
                  <p className="muted">Add the address where the parts should be delivered.</p>
                  <AddressForm onSaved={(a) => { addresses.reload(); setAddressId(a.id); }} submitLabel="Save and use this address" />
                </div>
              )}
              <div className="address-grid" role="radiogroup" aria-label="Delivery address">
                {addresses.data?.map((a) => (
                  <label key={a.id} className="radio-card">
                    <input type="radio" name="address" checked={addressId === a.id} onChange={() => setAddressId(a.id)} />
                    <span className="small">
                      <strong className="row" style={{ "--gap": "6px" }}><LuMapPin aria-hidden="true" size={14} />{a.full_name}</strong>
                      {a.line1}{a.line2 ? `, ${a.line2}` : ""}<br />{a.city}, {a.state} {a.pincode}<br /><span className="muted">{a.phone}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </section>

          <section className="card">
            <header className="card__head"><h2><span className="step-n">2</span> Payment</h2></header>
            <div className="card__body stack" style={{ "--gap": "10px" }} role="radiogroup" aria-label="Payment method">
              <label className="radio-card">
                <input type="radio" name="pay" checked={method === "cod"} onChange={() => setMethod("cod")} />
                <span><strong className="row" style={{ "--gap": "6px" }}><LuBanknote aria-hidden="true" size={16} /> Cash on delivery</strong><span className="small muted">Pay each seller's courier when your parts arrive.</span></span>
              </label>
              <label className="radio-card">
                <input type="radio" name="pay" checked={method === "online"} onChange={() => setMethod("online")} />
                <span><strong className="row" style={{ "--gap": "6px" }}><LuCreditCard aria-hidden="true" size={16} /> Pay online</strong><span className="small muted">UPI, cards and net banking. Refunds go back automatically if a seller cancels.</span></span>
              </label>
            </div>
          </section>

          <section className="card">
            <header className="card__head"><h2><span className="step-n">3</span> Review items</h2><Link to="/cart" className="small">Edit cart</Link></header>
            <ul className="review-lines">
              {quote?.groups.map((g, gi) => [
                <li key={`s${g.seller.id}`} className="review-lines__group">
                  <span className="grow">Shipment {gi + 1} of {quote.groups.length} · <span className="strong">{g.seller.name}</span></span>
                  <span className="nowrap muted">{plural(g.item_count ?? g.lines.reduce((n, l) => n + l.quantity, 0), "item")}</span>
                </li>,
                ...g.lines.map((l) => (
                  <li key={l.product_id}>
                    <span className="grow"><span className="strong">{l.title}</span><span className="small muted"> · {l.brand} {l.part_number}</span></span>
                    <span className="nowrap muted">{l.quantity} × {rupees(l.price_paise)}</span>
                    <span className="nowrap strong review-lines__amount">{rupees(l.line_total_paise)}</span>
                  </li>
                )),
                <li key={`t${g.seller.id}`} className="review-lines__sub">
                  <span className="grow">Delivery from {g.seller.name}</span>
                  <span className="nowrap review-lines__amount">{g.shipping_paise ? rupees(g.shipping_paise) : "Free"}</span>
                </li>,
                <li key={`u${g.seller.id}`} className="review-lines__sub">
                  <span className="grow strong">Shipment subtotal</span>
                  <span className="nowrap strong review-lines__amount">{rupees(g.subtotal_paise ?? g.items_paise + g.shipping_paise)}</span>
                </li>,
              ])}
            </ul>
            {vehicle && <div className="card__foot small">Fitment checked for <strong>{vehicle.variant.make} {vehicle.variant.model} {vehicle.variant.name} ({vehicle.year})</strong> — sellers see this on your order.</div>}
          </section>
        </div>

        <aside className="card cart-summary" aria-label="Order total">
          <div className="card__body stack">
            <h2>Total to pay</h2>
            {s ? (
              <SummaryRows
                rows={[
                  { label: `Items (${s.item_count})`, value: rupees(s.items_paise + (s.mechanic_discount_paise ?? 0)) },
                  ...(s.mechanic_discount_paise ? [{ label: `Trade discount (Tier ${quote?.mechanic?.tier ?? 1})`, value: <span className="ok-text">− {rupees(s.mechanic_discount_paise)}</span> }] : []),
                  { label: `Delivery (${quote!.groups.length} shipment${quote!.groups.length === 1 ? "" : "s"})`, value: s.shipping_paise ? rupees(s.shipping_paise) : "Free" },
                  { label: "Includes GST", value: rupees(s.gst_paise), muted: true },
                ]}
                total={{ label: method === "cod" ? "Pay on delivery" : "Pay now", value: rupees(s.total_paise) }}
              />
            ) : <div className="summary" role="status" aria-busy="true"><span className="sr-only">Loading</span>{[0, 1, 2].map((i) => <div key={i} className="row row--between"><Skeleton height={12} width="45%" /><Skeleton height={12} width={70} /></div>)}<Skeleton height={18} /></div>}
            {mrpSaving > 0 && <p className="small ok-text">MRP saving: you pay {rupees(mrpSaving)} less than MRP.</p>}
            {error && <Alert kind="bad">{error}</Alert>}
            <Button variant="primary" size="lg" block busy={busy} disabled={!quote || !addressId} onClick={() => void place()}>
              {method === "cod" ? "Place order" : "Continue to payment"}
            </Button>
            <p className="xs muted">
              {(return_window_days ?? 7) > 0
                ? `By placing the order you agree to the seller's ${return_window_days ?? 7}-day wrong-fit return policy.`
                : "By placing the order you agree to the seller's return policy."}
            </p>
          </div>
        </aside>
      </div>
      <Dialog open={adding} onClose={() => setAdding(false)} title="New address" wide>
        <AddressForm onSaved={(a) => { setAdding(false); addresses.reload(); setAddressId(a.id); }} submitLabel="Save address" />
      </Dialog>
    </div>
  );
}

/**
 * Payment step for online orders: Razorpay Checkout when the server has Razorpay keys, otherwise the
 * built-in test gateway (simulate success / failure).
 */
export function PaymentPage({ id }: { id: number }) {
  const order = useQuery<Order>(`/api/orders/${id}`);
  const { payments_test_mode, app_name } = useConfig();
  const { navigate } = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState<"" | "success" | "failure" | "retry" | "razorpay">("");
  const [payError, setPayError] = useState<string | null>(null);
  const o = order.data;

  if (order.error) return <div className="container page"><ErrorState message={order.error.message} /></div>;
  if (!o) return <SkeletonDetail container />;
  if (!o.payment) return <Redirect to={`/orders/${o.id}`} />;

  const razorpay = o.payment.provider === "razorpay";
  const payWithRazorpay = async () => {
    const p = o.payment!;
    if (!p.key_id) { toast("Online payment isn't set up right now.", "bad"); return; }
    setBusy("razorpay");
    setPayError(null);
    try {
      await openRazorpay({
        keyId: p.key_id,
        rzpOrderId: p.intent_id,
        amountPaise: o.total_paise,
        shopName: app_name,
        description: `Order ${o.number}`,
        prefill: { name: o.address.full_name, contact: o.address.phone },
        onSuccess: (r) => {
          void (async () => {
            try {
              await api.post<Order>(`/api/orders/${o.id}/payment/razorpay`, r);
              invalidate("/api/orders");
              toast(`Payment received for ${o.number}.`);
              navigate(`/orders/${o.id}?placed=1`, { replace: true });
            } catch (err) {
              setPayError(errorMessage(err));
              order.reload();
            } finally {
              setBusy("");
            }
          })();
        },
        onFailure: (message) => setPayError(message),
        onClose: () => setBusy(""),
      });
    } catch (err) {
      setPayError(errorMessage(err));
      setBusy("");
    }
  };

  const settle = async (outcome: "success" | "failure") => {
    setBusy(outcome);
    try {
      const updated = await api.post<Order>(`/api/orders/${o.id}/payment/confirm`, { intent_id: o.payment!.intent_id, outcome });
      invalidate("/api/orders");
      if (outcome === "success") { toast(`Payment received for ${updated.number}.`); navigate(`/orders/${o.id}?placed=1`, { replace: true }); }
      else { order.mutate(updated); toast("Payment failed. You can try again.", "bad"); }
    } catch (err) {
      toast(errorMessage(err), "bad");
    } finally {
      setBusy("");
    }
  };
  const retry = async () => {
    setBusy("retry");
    try { order.mutate(await api.post<Order>(`/api/orders/${o.id}/payment/retry`)); } catch (err) { toast(errorMessage(err), "bad"); } finally { setBusy(""); }
  };

  return (
    <div className="container page page--narrow">
      <div className="card paybox">
        <div className="card__body stack" style={{ "--gap": "18px" }}>
          {!razorpay && payments_test_mode && <Alert kind="warn" title="Test payment gateway">No money moves. Choose an outcome to simulate the bank's response.</Alert>}
          {razorpay && o.payment.key_id?.startsWith("rzp_test_") && (
            <Alert kind="warn" title="Razorpay test mode">No real money moves. Use card 4111 1111 1111 1111 (any future date, any CVV) or UPI ID success@razorpay.</Alert>
          )}
          <div className="stack" style={{ "--gap": "12px" }}>
            <div className="micro">Order {o.number}</div>
            <dl className="summary">
              <div className="summary__row"><dt>Items{o.item_count ? ` (${o.item_count})` : ""}</dt><dd>{rupees(o.items_paise + (o.mechanic_discount_paise ?? 0))}</dd></div>
              {(o.mechanic_discount_paise ?? 0) > 0 && (
                <div className="summary__row"><dt>Trade discount{o.mechanic_tier ? ` (Tier ${o.mechanic_tier})` : ""}</dt><dd className="ok-text">− {rupees(o.mechanic_discount_paise ?? 0)}</dd></div>
              )}
              <div className="summary__row"><dt>Delivery</dt><dd>{o.shipping_paise ? rupees(o.shipping_paise) : "Free"}</dd></div>
            </dl>
            <div>
              <div className="micro">Amount to pay</div>
              <h1 className="paybox__amount">{rupees(o.total_paise)}</h1>
            </div>
          </div>
          {payError && <Alert kind="bad" title="Payment didn't go through">{payError}</Alert>}
          {o.payment_status === "failed" || o.payment.status !== "created" ? (
            <>
              <Alert kind="bad" title="Payment didn't go through">Your order is saved. Try again, or cancel it from your orders.</Alert>
              <Button variant="primary" busy={busy === "retry"} onClick={() => void retry()}>Try payment again</Button>
            </>
          ) : razorpay ? (
            <>
              <Button variant="buy" size="lg" icon={LuLock} busy={busy === "razorpay"} onClick={() => void payWithRazorpay()}>Pay {rupees(o.total_paise)} securely</Button>
              <p className="xs muted">UPI, cards, net banking and wallets through Razorpay. We never see your card details.</p>
            </>
          ) : (
            <div className="row row--wrap">
              <Button variant="primary" icon={LuCircleCheck} busy={busy === "success"} onClick={() => void settle("success")}>Simulate successful payment</Button>
              <Button variant="danger" icon={LuFlaskConical} busy={busy === "failure"} onClick={() => void settle("failure")}>Simulate failure</Button>
            </div>
          )}
          <Link to={`/orders/${o.id}`} className="small">View order instead</Link>
        </div>
      </div>
    </div>
  );
}
