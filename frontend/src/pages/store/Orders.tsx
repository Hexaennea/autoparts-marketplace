import { useEffect, useState } from "react";
import { LuChevronRight, LuCircleCheck, LuDownload, LuPackage, LuSearch, LuStar, LuStore } from "react-icons/lu";
import ordersArt from "../../assets/art/orders-empty.gif";
import ordersArtStill from "../../assets/art/orders-empty-still.png";
import { api, ApiError, errorMessage } from "../../lib/api";
import { date, dateTime, rupees } from "../../lib/format";
import { invalidate, useDebounced, useQuery } from "../../lib/query";
import { Link, useSearchParams } from "../../lib/router";
import type { Fulfilment, Order, Paged } from "../../lib/types";
import { useCart, useToast } from "../../state/app";
import { WarrantyLine } from "../Warranty";
import { FALLBACK_ART, StatusBadge, SummaryRows, TrackingRoute } from "../../ui/commerce";
import { Alert, Button, Dialog, Empty, ErrorState, Field, PageHeader, Pagination, SkeletonCards, SkeletonDetail, Tabs } from "../../ui/core";

type StatusTab = "" | "awaiting_payment" | "active" | "delivered" | "returns" | "cancelled";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Parts in the order (older servers don't send item_count). */
const itemCount = (o: Order) => o.item_count ?? o.fulfilments.reduce((n, f) => n + f.items.reduce((m, i) => m + i.quantity, 0), 0);
const refunded = (o: Order) => o.refunded_paise ?? o.fulfilments.reduce((n, f) => n + (f.refund_paise ?? 0), 0);

/** How the order total was (or will be) paid, said in the total's label. */
function paidLabel(o: Order): string {
  const allCancelled = o.fulfilments.every((f) => f.status === "cancelled");
  if (o.payment_method === "cod") return o.payment_status === "cod_collected" ? "Paid on delivery" : allCancelled ? "Order total" : "Pay on delivery";
  if (o.payment_status === "paid" || o.payment_status === "refunded" || o.payment_status === "partially_refunded") return "Paid online";
  return allCancelled ? "Order total" : "To pay online";
}
const PERIODS = [
  { value: "", label: "Any time" },
  { value: "30d", label: "Last 30 days" },
  { value: "6m", label: "Last 6 months" },
  { value: "1y", label: "Last 1 year" },
];

export function OrdersPage() {
  const [params, update] = useSearchParams();
  const page = Number(params.get("page") ?? 1) || 1;
  const status = (params.get("status") ?? "") as StatusTab;
  const period = params.get("period") ?? "";
  const [text, setText] = useState(params.get("q") ?? "");
  const q = useDebounced(text.trim(), 300);
  // Only once the debounce has caught up with the box: otherwise "Clear filters" (text "" but the
  // debounced value still old) would briefly put the old search back into the URL.
  useEffect(() => { if (q === text.trim() && (params.get("q") ?? "") !== q) update({ q: q || null, page: null }, true); }, [q, text, params, update]);
  const orders = useQuery<Paged<Order> & { counts: Record<string, number> }>("/api/orders", { page, status, period, q: params.get("q") ?? "" }, { keepPrevious: true });
  const data = orders.data;
  const c = data?.counts ?? {};
  const filtered = Boolean(status || period || params.get("q"));
  // The box-and-magnifier animation loops; people who ask for less motion get its first frame.
  const emptyArt = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches ? ordersArtStill : ordersArt;
  const neverOrdered = data?.total === 0 && !filtered;
  return (
    <div className="container page">
      <PageHeader title="Orders" actions={<Button size="sm" to="/account/warranty">Warranty claims</Button>} />
      {!neverOrdered && (
        <div className="card order-filters">
          <Tabs<StatusTab>
            label="Order status"
            value={status}
            onChange={(s) => update({ status: s || null, page: null })}
            items={[
              { value: "", label: "All", count: c.all },
              ...(c.awaiting_payment || status === "awaiting_payment" ? [{ value: "awaiting_payment" as const, label: "Awaiting payment", count: c.awaiting_payment }] : []),
              { value: "active", label: "In progress", count: c.active },
              { value: "delivered", label: "Delivered", count: c.delivered },
              { value: "returns", label: "Returns", count: c.returns },
              { value: "cancelled", label: "Cancelled", count: c.cancelled },
            ]}
          />
          <div className="toolbar">
            <div className="input-group"><LuSearch aria-hidden="true" /><input className="input" type="search" placeholder="Order number or part name" aria-label="Search orders" maxLength={60} value={text} onChange={(e) => setText(e.target.value)} /></div>
            <select className="select" aria-label="Order date" value={period} onChange={(e) => update({ period: e.target.value || null, page: null })}>
              {PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
            {filtered && <Button variant="ghost" size="sm" onClick={() => { setText(""); update({ status: null, period: null, q: null, page: null }); }}>Clear filters</Button>}
          </div>
        </div>
      )}
      {orders.error && <ErrorState message={orders.error.message} onRetry={orders.reload} />}
      {!data && orders.loading && <SkeletonCards count={3} />}
      {neverOrdered && <div className="orders-empty"><Empty art={emptyArt} title="No orders yet" action={<Button to="/search" variant="primary">Find parts</Button>}>When you order parts, you'll track every shipment here.</Empty></div>}
      {data?.total === 0 && filtered && <div className="orders-empty"><Empty art={emptyArt} title="No data found">Try another tab, a different search or a longer time period.</Empty></div>}
      <div className="stack" style={{ "--gap": "12px" }}>
        {data?.items.map((o) => (
          <Link key={o.id} to={`/orders/${o.id}`} className="order-row card">
            <div className="order-row__head">
              <div><div className="micro">Order</div><div className="strong pn">{o.number}</div></div>
              <div><div className="micro">Placed</div><div>{date(o.created_at)}</div></div>
              <div><div className="micro">Items</div><div>{plural(itemCount(o), "part")}</div></div>
              <div>
                <div className="micro">Total</div>
                <div className="strong">{rupees(o.total_paise)}</div>
                {(o.mechanic_discount_paise ?? 0) > 0 && <div className="xs ok-text">Trade saving {rupees(o.mechanic_discount_paise ?? 0)}</div>}
              </div>
              {refunded(o) > 0 && (
                <div><div className="micro">Refunded</div><div>{rupees(refunded(o))}</div><div className="xs muted">Net {rupees(o.net_paid_paise ?? o.total_paise - refunded(o))}</div></div>
              )}
              <div className="grow"><div className="micro">Payment</div><StatusBadge status={o.payment_status} /></div>
              <LuChevronRight aria-hidden="true" className="order-row__chev" />
            </div>
            <div className="order-row__ships">
              {o.fulfilments.map((f) => (
                <div key={f.id} className="order-row__ship">
                  <div className="order-row__thumbs">{f.items.slice(0, 3).map((i) => <img key={i.id} src={i.image ?? FALLBACK_ART} alt="" width={48} height={48} />)}</div>
                  <div className="grow small"><div className="strong clamp-2">{f.items.map((i) => i.title).join(", ")}</div><div className="muted">from {f.seller.name}</div></div>
                  <StatusBadge status={f.status} />
                </div>
              ))}
            </div>
          </Link>
        ))}
      </div>
      {data && <Pagination page={data.page} pages={data.pages} total={data.total} perPage={data.per_page} onPage={(p) => update({ page: p > 1 ? p : null })} />}
    </div>
  );
}

/** Reason for a cancel or return; `askUpi` adds the UPI ID a cash on delivery refund is sent to. */
function ReasonDialog({ open, title, label, cta, askUpi = false, onClose, onSubmit }: { open: boolean; title: string; label: string; cta: string; askUpi?: boolean; onClose: () => void; onSubmit: (reason: string, upi: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [upi, setUpi] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ reason?: string; refund_upi?: string }>({});
  const submit = async () => {
    setBusy(true);
    setErrors({});
    try { await onSubmit(reason, upi); setReason(""); setUpi(""); } catch (err) {
      setErrors(err instanceof ApiError ? { reason: err.fields.reason ?? (err.fields.refund_upi ? undefined : err.message), refund_upi: err.fields.refund_upi } : { reason: errorMessage(err) });
    } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title={title} footer={<><Button variant="ghost" onClick={onClose}>Keep order</Button><Button variant="danger" busy={busy} onClick={() => void submit()}>{cta}</Button></>}>
      <div className="stack">
        <Field label={label} error={errors.reason}>{(p) => <textarea className="textarea" {...p} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        {askUpi && (
          <Field label="UPI ID for your refund" error={errors.refund_upi} hint="You paid cash, so Partzit sends the money back to this UPI ID once the seller gets the part back. For example name@okaxis.">
            {(p) => <input className="input" {...p} autoComplete="off" spellCheck={false} maxLength={100} value={upi} onChange={(e) => setUpi(e.target.value)} />}
          </Field>
        )}
      </div>
    </Dialog>
  );
}

function Shipment({ order, f, onChange }: { order: Order; f: Fulfilment; onChange: (o: Order) => void }) {
  const toast = useToast();
  const cart = useCart();
  const [dialog, setDialog] = useState<"" | "cancel" | "return">("");
  const unpaid = f.status === "pending_payment";
  const act = async (kind: "cancel" | "return", reason: string, upi = "") => {
    const updated = await api.post<Order>(`/api/orders/${order.id}/fulfilments/${f.id}/${kind}`, kind === "return" && order.payment_method === "cod" ? { reason, refund_upi: upi } : { reason });
    onChange(updated);
    invalidate("/api/orders");
    setDialog("");
    if (kind === "cancel" && unpaid) void cart.reload(); // the unpaid order's parts are back in the cart
    toast(kind === "cancel" ? (unpaid ? "Order cancelled. Nothing was charged. The parts are back in your cart." : "Cancelled. Any online payment will be refunded.") : "Return requested. The seller will arrange pickup.");
  };
  const terminal = f.status === "cancelled" || f.status === "pending_payment";
  return (
    <section className="card shipment" aria-label={`Shipment from ${f.seller.name}`}>
      <header className="card__head">
        <div className="row"><LuStore aria-hidden="true" /><span><span className="small muted">Shipment from </span><strong>{f.seller.name}</strong></span></div>
        <StatusBadge status={f.status} />
      </header>
      <div className="card__body stack" style={{ "--gap": "20px" }}>
        {!terminal && <TrackingRoute status={f.status} events={f.events} />}
        {f.tracking_number && (
          <div className="tracking"><LuPackage aria-hidden="true" /><span className="small">{f.carrier} tracking <span className="pn strong">{f.tracking_number}</span></span></div>
        )}
        {f.invoice_number && (
          <div className="row row--wrap"><a className="btn btn--secondary btn--sm" href={`/api/orders/${order.id}/fulfilments/${f.id}/invoice.pdf`} download><LuDownload aria-hidden="true" /> GST invoice</a></div>
        )}
        {f.status === "cancelled" && <Alert kind="bad" title="Cancelled">{f.cancel_reason}{f.refund_paise ? ` · ${rupees(f.refund_paise)} refunded` : ""}</Alert>}
        {f.status === "return_requested" && <Alert kind="warn" title="Return requested">{f.return_reason}{f.refund_upi ? ` · Refund to ${f.refund_upi}` : ""}</Alert>}
        {f.status === "return_requested" && f.return_pickup && (
          <Alert kind="info" title={f.return_pickup.received_at ? "Return reached the seller" : "Return pickup booked"}>
            {f.return_pickup.carrier} · tracking <span className="pn">{f.return_pickup.awb}</span>
            {f.return_pickup.status ? ` · ${f.return_pickup.status}` : ""}.{" "}
            {f.return_pickup.received_at
              ? "The seller is checking the parts. Your refund starts once they accept the return."
              : "Pack the parts in the original box with all accessories and keep it ready for the courier."}
          </Alert>
        )}
        {f.status === "returned" && (
          (f.refund_due_paise ?? 0) > 0 && !f.refund_paid_at
            ? <Alert kind="warn" title={`Refund of ${rupees(f.refund_due_paise ?? 0)} on its way`}>{f.refund_upi ? `Partzit will send it to ${f.refund_upi} within 3 working days.` : "Partzit will contact you to send it."}</Alert>
            : <Alert kind="ok" title="Returned">{f.refund_paise ? `${rupees(f.refund_paise)} refunded${f.refund_reference ? ` by UPI · reference ${f.refund_reference}` : ""}.` : "Refund settled with the seller."}</Alert>
        )}
        <ul className="cart-lines cart-lines--flat">
          {f.items.map((i) => (
            <li key={i.id} className="cart-line">
              <Link to={`/p/${i.product_id}`} className="cart-line__img"><img src={i.image ?? FALLBACK_ART} alt="" width={72} height={72} /></Link>
              <div className="cart-line__info">
                <div className="micro">{i.brand}</div>
                <Link to={`/p/${i.product_id}`} className="cart-line__title">{i.title}</Link>
                <div className="small muted"><span className="pn">{i.part_number}</span> · Qty {i.quantity} × {rupees(i.unit_price_paise)}</div>
                {i.list_price_paise != null && i.list_price_paise > i.unit_price_paise && (
                  <div className="small">
                    <span className="mrp"><span className="sr-only">List price </span>{rupees(i.list_price_paise)}</span>{" "}
                    <span className="off">Trade saving {rupees((i.list_price_paise - i.unit_price_paise) * i.quantity)}</span>
                  </div>
                )}
                <WarrantyLine order={order} item={i} onChange={onChange} />
                {f.status === "delivered" && (
                  i.reviewed
                    ? <Link to={`/p/${i.product_id}#reviews`} className="review-link review-link--done small"><LuCircleCheck aria-hidden="true" /> You reviewed this order</Link>
                    : <Link to={`/p/${i.product_id}?review_order=${order.id}#reviews`} className="review-link small"><LuStar aria-hidden="true" /> Write a review</Link>
                )}
              </div>
              <div className="cart-line__price"><div className="price">{rupees(i.line_total_paise)}</div></div>
            </li>
          ))}
        </ul>
        {(f.can_cancel || f.can_return) && (
          <div className="row">
            {f.can_cancel && <Button variant="danger" size="sm" onClick={() => setDialog("cancel")}>{unpaid ? "Cancel order" : "Cancel this shipment"}</Button>}
            {f.can_return && <Button size="sm" onClick={() => setDialog("return")}>Return — doesn't fit</Button>}
          </div>
        )}
        {f.events.length > 0 && (
          <details className="history">
            <summary className="small">Shipment history</summary>
            <ul className="events">{f.events.map((e, i) => <li key={i}><span className="muted">{dateTime(e.created_at)}</span><span><strong>{e.label}</strong>{e.note ? ` — ${e.note}` : ""}</span></li>)}</ul>
          </details>
        )}
      </div>
      <div className="card__foot">
        <dl className="summary">
          <div className="summary__row"><dt>Items ({f.item_count ?? f.items.reduce((n, i) => n + i.quantity, 0)})</dt><dd>{rupees(f.items_paise)}</dd></div>
          <div className="summary__row"><dt>Delivery</dt><dd>{f.shipping_paise ? rupees(f.shipping_paise) : "Free"}</dd></div>
          <div className="summary__row strong"><dt>Shipment total</dt><dd>{rupees(f.subtotal_paise ?? f.items_paise + f.shipping_paise)}</dd></div>
          {f.refund_paise > 0 && <div className="summary__row"><dt>Refunded</dt><dd className="ok-text">{rupees(f.refund_paise)}</dd></div>}
        </dl>
      </div>
      <ReasonDialog open={dialog === "cancel"} title={unpaid ? "Cancel this order?" : "Cancel this shipment?"} label="Why are you cancelling?" cta={unpaid ? "Cancel order" : "Cancel shipment"} onClose={() => setDialog("")} onSubmit={(r) => act("cancel", r)} />
      <ReasonDialog open={dialog === "return"} title="Return this shipment" label="What's wrong with the fit?" cta="Request return" askUpi={order.payment_method === "cod"} onClose={() => setDialog("")} onSubmit={(r, upi) => act("return", r, upi)} />
    </section>
  );
}

export function OrderPage({ id }: { id: number }) {
  const [params] = useSearchParams();
  const order = useQuery<Order>(`/api/orders/${id}`);
  const o = order.data;
  if (order.error) return <div className="container page"><ErrorState message={order.error.message} onRetry={order.reload} /></div>;
  if (!o) return <SkeletonDetail container />;
  const refund = refunded(o);
  const label = paidLabel(o);
  return (
    <div className="container page">
      <PageHeader crumb={`Order ${o.number}`} title={<>Order <span className="pn">{o.number}</span></>} subtitle={`Placed ${dateTime(o.created_at)}`} back={{ to: "/orders", label: "Orders" }} />
      {params.get("placed") && (
        <div className="placed card">
          <LuCircleCheck aria-hidden="true" />
          <div><h2>Thanks — your order is in.</h2><p className="muted">Each seller packs and ships their part of the order separately. We'll show tracking here as soon as it moves.</p></div>
        </div>
      )}
      {o.payment && <Alert kind="warn" title={o.payment_status === "failed" ? "Payment failed" : "Payment pending"} action={<Button size="sm" variant="primary" to={`/orders/${o.id}/pay`}>{o.payment_status === "failed" ? "Try again" : "Pay now"}</Button>}>Sellers start packing once payment is confirmed. You can also cancel the order.</Alert>}
      <div className="cart-layout">
        <div className="stack" style={{ "--gap": "16px" }}>
          {o.fulfilments.map((f) => <Shipment key={f.id} order={o} f={f} onChange={order.mutate} />)}
        </div>
        <aside className="stack" style={{ "--gap": "16px" }}>
          <section className="card"><div className="card__body stack">
            <h2>Payment</h2>
            <SummaryRows
              rows={[
                { label: "Items", value: rupees(o.items_paise + (o.mechanic_discount_paise ?? 0)) },
                ...(o.mechanic_discount_paise ? [{ label: `Trade discount (Tier ${o.mechanic_tier ?? 1})`, value: <span className="ok-text">− {rupees(o.mechanic_discount_paise)}</span> }] : []),
                { label: `Delivery (${plural(o.fulfilments.length, "shipment")})`, value: o.shipping_paise ? rupees(o.shipping_paise) : "Free" },
                { label: "Includes GST", value: rupees(o.gst_paise), muted: true },
                ...(refund > 0
                  ? [
                      { label: <strong>{label}</strong>, value: <strong>{rupees(o.total_paise)}</strong> },
                      { label: "Refunded", value: <span className="ok-text">− {rupees(refund)}</span> },
                    ]
                  : []),
              ]}
              total={refund > 0 ? { label: "Net paid", value: rupees(o.net_paid_paise ?? o.total_paise - refund) } : { label, value: rupees(o.total_paise) }}
            />
          </div></section>
          <section className="card"><div className="card__body stack" style={{ "--gap": "6px" }}>
            <h2>Delivering to</h2>
            <p className="small"><strong>{o.address.full_name}</strong><br />{o.address.line1}{o.address.line2 ? `, ${o.address.line2}` : ""}<br />{o.address.city}, {o.address.state} {o.address.pincode}<br /><span className="muted">{o.address.phone}</span></p>
            {o.vehicle_label && <p className="small muted">For {o.vehicle_label}</p>}
          </div></section>
        </aside>
      </div>
    </div>
  );
}
