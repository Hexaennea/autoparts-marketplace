import { useEffect, useState } from "react";
import { LuDownload, LuPackageCheck, LuPrinter, LuSearch, LuTruck } from "react-icons/lu";
import emptyArt from "../../assets/art/timing-belt.svg";
import { api, ApiError, errorMessage } from "../../lib/api";
import { date, dateTime, rupees } from "../../lib/format";
import { invalidate, useDebounced, useQuery } from "../../lib/query";
import { Link, useSearchParams } from "../../lib/router";
import type { Fulfilment, Paged } from "../../lib/types";
import { useToast } from "../../state/app";
import { Barcode, FALLBACK_ART, StatusBadge, SummaryRows, TrackingRoute } from "../../ui/commerce";
import { RefreshButton } from "../../ui/refresh";
import { refreshUnread } from "../../ui/notifications";
import { Alert, Badge, Button, Card, Dialog, Empty, ErrorState, Field, PageHeader, Pagination, SkeletonDetail, SkeletonTable, Tabs } from "../../ui/core";

interface Row {
  id: number; status: string; status_label: string; items_paise: number; shipping_paise: number; created_at: string;
  tracking_number: string | null; carrier: string | null; number: string; ship_city: string; ship_state: string;
  payment_method: string; units: number; first_item: string;
  net_paise?: number; payout_state?: PayoutState | null; payable_at?: string | null; payout_hold_note?: string | null;
}

type PayoutState = "paid" | "due" | "on_hold" | "in_window";

type Tab = "placed" | "packed" | "shipped" | "delivered" | "returns" | "cancelled" | "all";

/** Payout state of a delivered order, as a badge. */
function PayoutBadge({ state, payableAt }: { state: PayoutState | null | undefined; payableAt?: string | null | undefined }) {
  if (!state) return <span className="muted">—</span>;
  if (state === "paid") return <Badge kind="ok">Paid</Badge>;
  if (state === "due") return <Badge kind="info">Due</Badge>;
  if (state === "on_hold") return <Badge kind="warn">On hold</Badge>;
  return <><Badge>In return window</Badge>{payableAt && <span className="cell-sub">Payable {date(payableAt)}</span>}</>;
}

export function SellerOrdersPage() {
  const [params, update] = useSearchParams();
  // "to_ship" is the old combined tab (placed + packed); it now opens "To pack".
  const raw = params.get("status");
  const status = (!raw || raw === "to_ship" ? "placed" : raw) as Tab;
  const page = Number(params.get("page") ?? 1) || 1;
  const [text, setText] = useState(params.get("q") ?? "");
  const q = useDebounced(text, 300);
  useEffect(() => { if ((params.get("q") ?? "") !== q) update({ q: q || null, page: null }); }, [q, params, update]);
  const list = useQuery<Paged<Row> & { counts: Record<string, number> }>("/api/seller/orders", { status: status === "all" ? undefined : status, q: params.get("q") ?? "", page }, { keepPrevious: true });
  const d = list.data;
  const c = d?.counts ?? {};
  const showPayout = status === "delivered" || status === "all";
  return (
    <>
      <PageHeader title="Orders" subtitle="Pack within a day and ship within two. Buyers see every step."
        actions={<RefreshButton onRefresh={async () => { await list.refresh(); invalidate("/api/seller/dashboard"); void refreshUnread(); }} />} />
      <Card>
        <Tabs<Tab>
          label="Order status"
          value={status}
          onChange={(s) => update({ status: s === "placed" ? null : s, page: null })}
          items={[
            { value: "placed", label: "To pack", count: c.placed ?? 0 }, { value: "packed", label: "To ship", count: c.packed ?? 0 },
            { value: "shipped", label: "Shipped", count: c.shipped ?? 0 },
            { value: "delivered", label: "Delivered", count: c.delivered ?? 0 }, { value: "returns", label: "Returns", count: c.returns ?? 0 },
            { value: "cancelled", label: "Cancelled", count: c.cancelled ?? 0 }, { value: "all", label: "All", count: c.all ?? 0 },
          ]}
        />
        <div className="toolbar"><div className="input-group"><LuSearch aria-hidden="true" /><input className="input" type="search" placeholder="Order number" aria-label="Search by order number" value={text} onChange={(e) => setText(e.target.value)} /></div></div>
        {list.error && <ErrorState message={list.error.message} onRetry={list.reload} />}
        {!d && <SkeletonTable rows={6} cols={showPayout ? 8 : 7} />}
        {d?.total === 0 && (status === "placed" && !q
          ? <Empty art={emptyArt} title="No data found">Nothing to pack right now. New orders appear here the moment they're paid.</Empty>
          : d.total === 0 && status === "packed" && !q
          ? <Empty art={emptyArt} title="No data found">Nothing to ship right now. Orders you mark as packed wait here until you add the courier and tracking number.</Empty>
          : <Empty art={emptyArt} title="No data found">{q ? "Try another tab or a different order number." : "Try another tab."}</Empty>)}
        {d && d.total > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Order</th><th>Items</th><th>Ship to</th><th>Payment</th><th className="right">Amount</th><th className="right">You receive</th><th>Status</th>{showPayout && <th>Payout</th>}</tr></thead>
              <tbody>
                {d.items.map((r) => (
                  <tr key={r.id}>
                    <td><Link to={`/seller/orders/${r.id}`} className="table-title pn">{r.number}</Link><span className="cell-sub">{dateTime(r.created_at)}</span></td>
                    <td><span className="clamp-2 cell-narrow">{r.first_item}</span><span className="cell-sub">{r.units} unit{r.units === 1 ? "" : "s"}</span></td>
                    <td>{r.ship_city}</td>
                    <td>{r.payment_method === "cod" ? "COD" : "Prepaid"}</td>
                    <td className="right">{rupees(r.items_paise + r.shipping_paise)}</td>
                    <td className="right strong">{r.net_paise === undefined ? "—" : rupees(r.net_paise)}</td>
                    <td><StatusBadge status={r.status} />{r.tracking_number && <span className="cell-sub pn">{r.tracking_number}</span>}</td>
                    {showPayout && <td><PayoutBadge state={r.payout_state} payableAt={r.payable_at} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {d && <Pagination page={d.page} pages={d.pages} total={d.total} perPage={d.per_page} onPage={(p) => update({ page: p > 1 ? p : null })} />}
      </Card>
    </>
  );
}

interface Detail extends Fulfilment {
  order: { id: number; number: string; created_at: string; payment_method: string; payment_status: string; vehicle_label: string | null; mechanic_tier?: 1 | 2 | null };
  ship_to: { full_name: string; phone: string; line1: string; line2: string | null; landmark: string | null; city: string; state: string; pincode: string };
  ship_from: { display_name: string; business_name: string; gstin: string; address_line: string; city: string; state: string; pincode: string; phone: string };
  commission_paise: number; commission_bps: number; tcs_paise: number; net_paise: number; cod_amount_paise: number; actions: string[];
  return_window_days?: number;
  payout?: { payout_state: PayoutState | null; payable_at: string | null; reference: string | null; paid_at: string | null; hold_note: string | null };
  shipping?: { provider: "manual" | "shiprocket"; shiprocket_mode: "live" | "practice" | null; label_url: string | null; courier_status: string | null; courier_status_at: string | null; practice: boolean; return_pickup?: ReturnPickup | null };
}

export interface ReturnPickup { carrier: string | null; awb: string; status: string | null; status_at: string | null; booked_at: string | null; received_at: string | null; practice: boolean }

/** Courier statuses the practice buttons can pretend Shiprocket sent for a return parcel. */
const PRACTICE_RETURN_STEPS: { status: string; label: string }[] = [
  { status: "OUT FOR PICKUP", label: "Out for pickup" },
  { status: "PICKED UP", label: "Picked up" },
  { status: "IN TRANSIT", label: "In transit" },
  { status: "DELIVERED", label: "Delivered to seller" },
  { status: "PICKUP FAILED", label: "Pickup failed" },
];

/** Courier statuses the practice buttons can pretend Shiprocket sent, in delivery order. */
const PRACTICE_STEPS: { status: string; label: string }[] = [
  { status: "PICKED UP", label: "Picked up" },
  { status: "IN TRANSIT", label: "In transit" },
  { status: "OUT FOR DELIVERY", label: "Out for delivery" },
  { status: "DELIVERED", label: "Delivered" },
  { status: "UNDELIVERED", label: "Delivery failed" },
];

/** Where this order's money stands: one sentence under "Your earnings". */
function payoutText(d: Detail): string {
  const days = d.return_window_days ?? 7;
  const p = d.payout;
  if (d.status === "cancelled" || d.status === "returned") return "Nothing is paid out for this order.";
  if (d.status === "return_requested") return "Paid out once the return request is settled.";
  if (!p || !p.payout_state) return `Paid out after delivery and the ${days}-day return window.`;
  if (p.payout_state === "paid") return `Paid in payout ${p.reference ?? ""}${p.paid_at ? ` on ${date(p.paid_at)}` : ""}.`;
  if (p.payout_state === "on_hold") return `On hold${p.hold_note ? `: ${p.hold_note}` : ""}. It is paid once this is sorted out.`;
  if (p.payout_state === "due") return `Due in the next payout${p.payable_at ? ` (payable since ${date(p.payable_at)})` : ""}.`;
  return `Due on ${p.payable_at ? date(p.payable_at) : "—"}, after the ${days}-day return window.`;
}

const ROUTE_STATUSES = new Set(["placed", "packed", "shipped", "delivered"]);

const CARRIERS = ["Delhivery", "Blue Dart", "DTDC", "Ekart", "Xpressbees", "Shadowfax", "India Post"];

export function SellerOrderPage({ id }: { id: number }) {
  const q = useQuery<Detail>(`/api/seller/orders/${id}`);
  const toast = useToast();
  const [dialog, setDialog] = useState<"" | "ship" | "cancel" | "reject_return" | "slip" | "label" | "cancel_booking">("");
  const [form, setForm] = useState({ carrier: "Delhivery", tracking_number: "", reason: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const d = q.data;

  const act = async (action: string, body: Record<string, string> = {}) => {
    setBusy(action);
    setErrors({});
    try {
      q.mutate(await api.post<Detail>(`/api/seller/orders/${id}/${action}`, body));
      invalidate("/api/seller/");
      setDialog("");
      toast({ pack: "Marked as packed.", ship: "Shipped — the buyer can track it now.", ship_shiprocket: "Courier booked with Shiprocket. Print the label and keep the parcel ready for pickup.", cancel_booking: "Shiprocket booking cancelled. The order is back to packed.", refresh_label: "Label ready.", practice_update: "Practice courier update applied.", book_return_pickup: "Return pickup booked. The buyer has been told to keep the parts packed.", practice_return_update: "Practice return update applied.", deliver: "Marked as delivered.", cancel: "Order cancelled and stock restored.", accept_return: "Return accepted. Refund recorded and stock restored.", reject_return: "Return declined." }[action] ?? "Updated.");
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields);
      toast(errorMessage(err), "bad");
    } finally { setBusy(""); }
  };

  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  if (!d) return <SkeletonDetail />;
  const a = d.ship_to;
  const has = (x: string) => d.actions.includes(x);
  // The route already shows placed/packed/shipped/delivered with their dates; list only what it can't show
  // (shipping notes, returns, refunds), so nothing appears twice.
  const extraEvents = d.events.filter((e) => !ROUTE_STATUSES.has(e.status) || (e.note && e.status !== "shipped"));
  const isCod = d.order.payment_method === "cod";
  const codCollected = isCod && (d.order.payment_status === "cod_collected" || ["delivered", "return_requested", "returned"].includes(d.status));

  return (
    <>
      <PageHeader
        crumb={`Order ${d.order.number}`}
        title={<>Order <span className="pn">{d.order.number}</span></>}
        subtitle={`Placed ${dateTime(d.order.created_at)} · ${d.order.payment_method === "cod" ? "Cash on delivery" : "Prepaid"}`}
        back={{ to: "/seller/orders", label: "Orders" }}
        actions={
          <>
            <RefreshButton onRefresh={() => q.refresh()} />
            <Button icon={LuPrinter} onClick={() => setDialog("slip")}>Packing slip</Button>
            {d.invoice_number && <a className="btn btn--secondary" href={`/api/seller/orders/${d.id}/invoice.pdf`} download><LuDownload aria-hidden="true" /> GST invoice</a>}
            {has("pack") && <Button variant="primary" icon={LuPackageCheck} busy={busy === "pack"} onClick={() => void act("pack")}>Mark packed</Button>}
            {has("ship") && <Button variant="primary" icon={LuTruck} onClick={() => setDialog("ship")}>Ship order</Button>}
            {has("deliver") && <Button variant="primary" busy={busy === "deliver"} onClick={() => void act("deliver")}>Mark delivered</Button>}
            {has("accept_return") && <Button variant="primary" busy={busy === "accept_return"} onClick={() => void act("accept_return")}>Accept return</Button>}
            {has("reject_return") && <Button onClick={() => setDialog("reject_return")}>Decline return</Button>}
            {has("cancel") && <Button variant="danger" onClick={() => setDialog("cancel")}>Cancel</Button>}
          </>
        }
      />
      {d.status === "return_requested" && <div className="mb-4"><Alert kind="warn" title="The buyer wants to return this">{d.return_reason}</Alert></div>}
      {d.status === "return_requested" && (has("book_return_pickup") || d.shipping?.return_pickup) && (
        <div className="mb-4">
          <Card title="Return pickup" pad>
            {!d.shipping?.return_pickup ? (
              <div className="stack" style={{ "--gap": "10px" }}>
                <p className="small">Book a Shiprocket return: the courier collects the parts from the buyer and brings them to your shop. Accept the return after you check the parts.</p>
                <div><Button variant="primary" icon={LuTruck} busy={busy === "book_return_pickup"} onClick={() => void act("book_return_pickup")}>Book return pickup</Button></div>
                {d.shipping?.shiprocket_mode === "practice" && <p className="xs muted">Practice mode: nothing is sent to Shiprocket and no courier comes.</p>}
              </div>
            ) : (
              <div className="stack" style={{ "--gap": "10px" }}>
                <p className="small">{d.shipping.return_pickup.carrier} · <span className="pn strong">{d.shipping.return_pickup.awb}</span><span className="muted"> · via Shiprocket{d.shipping.return_pickup.practice ? " (practice)" : ""}</span></p>
                {d.shipping.return_pickup.status && <p className="small">Courier status: <strong>{d.shipping.return_pickup.status}</strong>{d.shipping.return_pickup.status_at ? <span className="muted"> · {dateTime(d.shipping.return_pickup.status_at)}</span> : null}</p>}
                {d.shipping.return_pickup.received_at
                  ? <Alert kind="ok" title="Return parcel delivered to you">Check the parts, then accept the return to refund the buyer, or decline it with a reason.</Alert>
                  : <p className="small muted">Accept the return once the parcel reaches you and the parts are in order.</p>}
                {has("practice_return_update") && (
                  <div className="practice-box">
                    <div className="xs strong">Practice mode: pretend the courier sent an update</div>
                    <div className="row row--wrap" style={{ "--gap": "6px" }}>
                      {PRACTICE_RETURN_STEPS.map((p) => <Button key={p.status} size="sm" busy={busy === "practice_return_update"} onClick={() => void act("practice_return_update", { courier_status: p.status })}>{p.label}</Button>)}
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      )}
      {d.order.vehicle_label && <div className="mb-4"><Alert kind="info">Buyer's car: <strong>{d.order.vehicle_label}</strong></Alert></div>}
      {d.order.mechanic_tier && <div className="mb-4"><Alert kind="info" title="Mechanic order">A garage bought this at the trade price, so the item price is a little lower than your listing and your commission is lower too. Your earnings are shown below.</Alert></div>}
      <div className="grid-2">
        <div className="stack-lg">
          <Card title="Progress" actions={<StatusBadge status={d.status} />} pad>
            {d.status === "cancelled" ? <Alert kind="bad" title="Cancelled">{d.cancel_reason}</Alert> : <TrackingRoute status={d.status} events={d.events} />}
            {d.tracking_number && <p className="small mt-4">{d.carrier} · <span className="pn strong">{d.tracking_number}</span>{d.shipping?.provider === "shiprocket" && <span className="muted"> · via Shiprocket{d.shipping.practice ? " (practice)" : ""}</span>}</p>}
            {d.shipping?.provider === "shiprocket" && d.tracking_number && (
              <div className="stack mt-2" style={{ "--gap": "10px" }}>
                {d.shipping.courier_status && <p className="small">Courier status: <strong>{d.shipping.courier_status}</strong>{d.shipping.courier_status_at ? <span className="muted"> · {dateTime(d.shipping.courier_status_at)}</span> : null}</p>}
                <div className="row row--wrap" style={{ "--gap": "8px" }}>
                  {d.shipping.label_url && <a className="btn btn--secondary btn--sm" href={d.shipping.label_url} target="_blank" rel="noopener noreferrer"><LuPrinter aria-hidden="true" /> Shipping label</a>}
                  {d.shipping.practice && <Button size="sm" icon={LuPrinter} onClick={() => setDialog("label")}>Practice label</Button>}
                  {has("refresh_label") && <Button size="sm" busy={busy === "refresh_label"} onClick={() => void act("refresh_label")}>Get label</Button>}
                  {has("cancel_booking") && <Button size="sm" variant="ghost" onClick={() => setDialog("cancel_booking")}>Cancel booking</Button>}
                </div>
                {has("practice_update") && (
                  <div className="practice-box">
                    <div className="xs strong">Practice mode: pretend the courier sent an update</div>
                    <div className="row row--wrap" style={{ "--gap": "6px" }}>
                      {PRACTICE_STEPS.map((p) => <Button key={p.status} size="sm" busy={busy === "practice_update"} onClick={() => void act("practice_update", { courier_status: p.status })}>{p.label}</Button>)}
                    </div>
                  </div>
                )}
              </div>
            )}
            {extraEvents.length > 0 && (
              <ul className="events mt-4">{extraEvents.map((e, i) => <li key={i}><span className="muted">{dateTime(e.created_at)}</span><span><strong>{e.label}</strong>{e.note ? ` — ${e.note}` : ""}</span></li>)}</ul>
            )}
          </Card>
          <Card title={`Items (${d.items.reduce((s, i) => s + i.quantity, 0)})`}>
            <ul className="cart-lines">
              {d.items.map((i) => (
                <li key={i.id} className="cart-line">
                  <span className="cart-line__img"><img src={i.image ?? FALLBACK_ART} alt="" width={72} height={72} /></span>
                  <div className="cart-line__info"><div className="micro">{i.brand}</div><Link to={`/seller/listings/${i.product_id}`} className="cart-line__title">{i.title}</Link><div className="small muted"><span className="pn">{i.part_number}</span> · SKU {i.sku}</div></div>
                  <div className="cart-line__price"><div className="strong">{i.quantity} × {rupees(i.unit_price_paise)}</div><div className="small">{rupees(i.line_total_paise)}</div></div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <div className="stack-lg">
          <Card title="Ship to" pad>
            <p className="small"><strong>{a.full_name}</strong><br />{a.line1}{a.line2 ? `, ${a.line2}` : ""}{a.landmark ? ` (near ${a.landmark})` : ""}<br />{a.city}, {a.state} <span className="pn">{a.pincode}</span><br />{a.phone}</p>
            {isCod && (
              <p className="small mt-2">
                Cash on delivery:{" "}
                {d.status === "cancelled" ? "not collected (cancelled)." : codCollected ? <><strong>{rupees(d.cod_amount_paise)}</strong> collected.</> : <>collect <strong>{rupees(d.cod_amount_paise)}</strong> at delivery.</>}
              </p>
            )}
            {!isCod && <p className="small mt-2">Paid online{d.refund_paise ? ` · ${rupees(d.refund_paise)} refunded` : ""}.</p>}
          </Card>
          <Card title="Your earnings" pad>
            <SummaryRows
              rows={[
                { label: "Items", value: rupees(d.items_paise) },
                { label: "Delivery charged", value: rupees(d.shipping_paise) },
                { label: `Commission (${d.commission_bps / 100}%)`, value: `− ${rupees(d.commission_paise)}` },
                { label: "TCS (1% under GST)", value: `− ${rupees(d.tcs_paise)}` },
                ...(d.refund_paise ? [{ label: "Refunded to buyer", value: rupees(d.refund_paise), muted: true }] : []),
              ]}
              total={{ label: "You receive", value: rupees(d.status === "cancelled" || d.status === "returned" ? 0 : d.net_paise) }}
            />
            <p className="small mt-2">{payoutText(d)}</p>
          </Card>
        </div>
      </div>

      <Dialog open={dialog === "ship"} onClose={() => setDialog("")} title="Ship this order" footer={<><Button variant="ghost" onClick={() => setDialog("")}>Not yet</Button><Button variant={has("ship_shiprocket") ? "secondary" : "primary"} busy={busy === "ship"} onClick={() => void act("ship", { carrier: form.carrier, tracking_number: form.tracking_number })}>Confirm shipment</Button></>}>
        {has("ship_shiprocket") && (
          <div className="ship-choice">
            <div className="strong">Ship with Shiprocket</div>
            <p className="small muted">
              {d.shipping?.shiprocket_mode === "practice"
                ? "Practice mode: no real courier is booked and nothing is charged. You get a practice AWB and label to try the full flow."
                : "Books the cheapest suitable courier, gets the AWB, requests pickup from your shop and makes the label. The charge comes from the Partzit Shiprocket wallet."}
            </p>
            <div><Button variant="primary" icon={LuTruck} busy={busy === "ship_shiprocket"} onClick={() => void act("ship_shiprocket")}>Ship with Shiprocket</Button></div>
            <div className="ship-choice__or small muted">Or, if you booked the courier yourself, enter its tracking number:</div>
          </div>
        )}
        <div className="stack">
          <Field label="Courier" error={errors.carrier}>{(p) => <select className="select" {...p} value={form.carrier} onChange={(e) => setForm({ ...form, carrier: e.target.value })}>{CARRIERS.map((c) => <option key={c}>{c}</option>)}</select>}</Field>
          <Field label="Tracking / AWB number" error={errors.tracking_number} hint="6–40 letters or numbers">{(p) => <input className="input pn" {...p} value={form.tracking_number} maxLength={40} onChange={(e) => setForm({ ...form, tracking_number: e.target.value.replace(/[^A-Za-z0-9-]/g, "") })} />}</Field>
        </div>
      </Dialog>
      <Dialog open={dialog === "cancel" || dialog === "reject_return"} onClose={() => setDialog("")} title={dialog === "cancel" ? "Cancel this order?" : "Decline the return?"} footer={<><Button variant="ghost" onClick={() => setDialog("")}>Back</Button><Button variant="danger" busy={busy === dialog} onClick={() => void act(dialog, { reason: form.reason })}>{dialog === "cancel" ? "Cancel order" : "Decline return"}</Button></>}>
        <Field label={dialog === "cancel" ? "Reason the buyer will see" : "Why is the return declined?"} error={errors.reason}>{(p) => <textarea className="textarea" {...p} maxLength={500} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />}</Field>
        {dialog === "cancel" && <p className="xs muted mt-2">Stock is restored and any online payment is refunded. Frequent cancellations lower your seller rating.</p>}
      </Dialog>
      <Dialog open={dialog === "cancel_booking"} onClose={() => setDialog("")} title="Cancel the Shiprocket booking?" footer={<><Button variant="ghost" onClick={() => setDialog("")}>Keep it</Button><Button variant="danger" busy={busy === "cancel_booking"} onClick={() => void act("cancel_booking")}>Cancel booking</Button></>}>
        <p className="small">The courier won't come for pickup and the charge goes back to the Shiprocket wallet. The order goes back to packed, so you can ship it again.</p>
      </Dialog>
      <Dialog open={dialog === "label"} onClose={() => setDialog("")} title="Practice shipping label" wide footer={<Button variant="primary" icon={LuPrinter} onClick={() => window.print()}>Print</Button>}>
        <div className="packing-slip spec-label">
          <div className="spec-label__head"><span className="spec-label__brand">{d.carrier}</span><span className="micro">PRACTICE · NOT A REAL SHIPMENT</span></div>
          <div className="spec-label__grid" style={{ "--cols": 2 }}>
            <div className="spec-label__cell spec-label__cell--wide"><div className="micro">AWB</div><Barcode value={d.tracking_number ?? ""} /></div>
            <div className="spec-label__cell"><div className="micro">Ship to</div><div className="small strong">{a.full_name}<br />{a.line1}{a.line2 ? `, ${a.line2}` : ""}<br />{a.city}, {a.state} {a.pincode}<br />{a.phone}</div></div>
            <div className="spec-label__cell"><div className="micro">Return to</div><div className="small">{d.ship_from.business_name}<br />{d.ship_from.address_line}<br />{d.ship_from.city}, {d.ship_from.state} {d.ship_from.pincode}</div></div>
            <div className="spec-label__cell"><div className="micro">Order</div><div className="spec-label__value pn">{d.order.number}</div></div>
            <div className="spec-label__cell"><div className="micro">{d.cod_amount_paise ? "Collect on delivery" : "Payment"}</div><div className="spec-label__value">{d.cod_amount_paise ? rupees(d.cod_amount_paise) : "Prepaid"}</div></div>
          </div>
        </div>
      </Dialog>
      <Dialog open={dialog === "slip"} onClose={() => setDialog("")} title="Packing slip" wide footer={<Button variant="primary" icon={LuPrinter} onClick={() => window.print()}>Print</Button>}>
        <div className="packing-slip spec-label">
          <div className="spec-label__head"><span className="spec-label__brand">{d.ship_from.display_name}</span><span className="micro">Sold through Partzit</span></div>
          <div className="spec-label__grid" style={{ "--cols": 2 }}>
            {/* Goes inside the parcel: the shop name only, so buyers keep ordering through Partzit. */}
            <div className="spec-label__cell"><div className="micro">From</div><div className="small">{d.ship_from.display_name}<br /><span className="muted">Seller on Partzit</span></div></div>
            <div className="spec-label__cell"><div className="micro">Ship to</div><div className="small strong">{a.full_name}<br />{a.line1}{a.line2 ? `, ${a.line2}` : ""}<br />{a.city}, {a.state} {a.pincode}<br />{a.phone}</div></div>
            <div className="spec-label__cell"><div className="micro">Order</div><div className="spec-label__value pn">{d.order.number}</div></div>
            <div className="spec-label__cell"><div className="micro">{d.cod_amount_paise ? "Collect on delivery" : "Payment"}</div><div className="spec-label__value">{d.cod_amount_paise ? rupees(d.cod_amount_paise) : "Prepaid"}</div></div>
            {d.items.map((i) => (
              <div key={i.id} className="spec-label__cell spec-label__cell--wide row row--between">
                <div><div className="small strong">{i.quantity} × {i.title}</div><div className="xs pn">{i.part_number} · SKU {i.sku}</div></div>
                <Barcode value={i.sku} height={36} />
              </div>
            ))}
          </div>
          <div className="spec-label__foot"><span className="xs muted">Placed {date(d.order.created_at)}</span><Barcode value={d.order.number} /></div>
        </div>
      </Dialog>
    </>
  );
}
