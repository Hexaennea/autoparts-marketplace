import { useEffect, useState } from "react";
import { LuCircleCheck, LuDownload, LuExternalLink, LuX } from "react-icons/lu";
import { api, ApiError, errorMessage } from "../../lib/api";
import { date, dateTime, paiseToInput, parseRupees, percentOff, relative, rupees, warranty } from "../../lib/format";
import { useChanged } from "../../lib/changed";
import { invalidate, useQuery } from "../../lib/query";
import { Link } from "../../lib/router";
import type { Fulfilment, Order, Paged, Variant } from "../../lib/types";
import { useToast } from "../../state/app";
import { FALLBACK_ART, StatusBadge, SummaryRows, TrackingRoute } from "../../ui/commerce";
import { Alert, Badge, Button, Card, Dialog, ErrorState, Field, NoData, PageHeader, Pagination, SkeletonDetail, SkeletonForm, SkeletonTable, Tabs } from "../../ui/core";
import { RefreshButton } from "../../ui/refresh";
import { MoneyRows, SearchBar, useSearchText } from "./People";

/* ---------------- listing moderation ---------------- */

interface ModRow {
  id: number; title: string; part_number: string; price_paise: number; mrp_paise: number; stock: number; status: string; updated_at: string;
  condition: string; is_universal: boolean; brand: string; brand_is_oem: boolean; category: string; seller_id: number; seller: string;
  fitment_count: number; image: string | null;
}

export function ModerationPage() {
  const [text, setText, params, update] = useSearchText();
  const status = params.get("status") ?? "pending";
  const page = Number(params.get("page") ?? 1) || 1;
  const q = useQuery<Paged<ModRow> & { counts: Record<string, number> }>("/api/admin/products", { status: status === "all" ? "" : status, q: params.get("q") ?? "", page }, { keepPrevious: true });
  const d = q.data;
  const c = d?.counts ?? {};
  return (
    <>
      <PageHeader title="Listing review" subtitle="Check the part number, brand, photos and fitment before a listing goes live." />
      <Card>
        <Tabs label="Listing status" value={status} onChange={(s) => update({ status: s === "pending" ? null : s, page: null })}
          items={[{ value: "pending", label: "To review", count: c.pending ?? 0 }, { value: "active", label: "Live", count: c.active ?? 0 }, { value: "rejected", label: "Rejected", count: c.rejected ?? 0 }, { value: "draft", label: "Drafts", count: c.draft ?? 0 }, { value: "all", label: "All" }]} />
        <SearchBar value={text} onChange={setText} placeholder="Search title, part number or seller" />
        {!d && <SkeletonTable rows={6} cols={7} thumb />}
        {/* An empty review queue is good news; any other empty tab or a search with no match is just "No data found". */}
        {d?.total === 0 && (status === "pending" && !(params.get("q") ?? "").trim()
          ? <div className="empty"><LuCircleCheck size={40} aria-hidden="true" /><h2>Queue is clear</h2><p>New and edited listings land here for review.</p></div>
          : <NoData />)}
        {d && d.total > 0 && (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Listing</th><th>Seller</th><th>Fits</th><th className="right">Price</th><th className="right">Stock</th><th>Status</th><th>{status === "pending" ? "Waiting" : "Updated"}</th></tr></thead>
            <tbody>{d.items.map((r) => (
              <tr key={r.id}>
                <td><div className="row" style={{ "--gap": "12px" }}><img className="thumb" src={r.image ?? FALLBACK_ART} alt="" /><div><Link to={`/admin/listings/${r.id}`} className="table-title clamp-2">{r.title}</Link><span className="cell-sub"><span className="pn">{r.part_number}</span> · {r.brand}{r.condition === "oem_genuine" ? " (OEM genuine)" : ""} · {r.category}</span></div></div></td>
                <td><Link to={`/admin/sellers/${r.seller_id}`}>{r.seller}</Link></td>
                <td className="nowrap">{r.is_universal ? "Universal" : `${r.fitment_count} variants`}</td>
                <td className="right">{rupees(r.price_paise)}<span className="cell-sub">{percentOff(r.price_paise, r.mrp_paise)}% off MRP</span></td>
                <td className="right">{r.stock > 0 ? r.stock : <span className="muted">Out of stock</span>}</td>
                <td><StatusBadge status={r.status} /></td>
                <td className="nowrap muted">{status === "pending" ? relative(r.updated_at) : date(r.updated_at)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {d && <Pagination page={d.page} pages={d.pages} total={d.total} perPage={d.per_page} onPage={(p) => update({ page: p > 1 ? p : null })} />}
      </Card>
    </>
  );
}

interface AdminListing {
  id: number; sku: string; title: string; description: string; part_number: string; condition: string; price_paise: number; mrp_paise: number;
  stock: number; gst_rate_bps: number; hsn_code: string; warranty_months: number; weight_grams: number; status: string; moderation_note: string | null;
  is_universal: boolean; oem_numbers: string[]; specs: { label: string; value: string }[]; fitment: Variant[];
  images: { id: number; url: string; thumb: string }[]; brand: string; category: string; updated_at: string;
  seller: { id: number; display_name: string; kyc_status: string; city: string };
  same_part_number: { id: number; title: string; seller: string; status: string }[];
}

export function AdminListingPage({ id }: { id: number }) {
  const q = useQuery<AdminListing>(`/api/admin/products/${id}`);
  const toast = useToast();
  const [decision, setDecision] = useState<"" | "approve" | "reject" | "takedown">("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const l = q.data;
  const decide = async (d: "approve" | "reject" | "takedown") => {
    setBusy(true);
    setError(undefined);
    try {
      q.mutate(await api.post<AdminListing>(`/api/admin/products/${id}/moderate`, { decision: d, note }));
      invalidate("/api/admin/");
      toast(d === "approve" ? "Approved — the listing is live." : d === "reject" ? "Sent back to the seller with your note." : "Taken down.");
      setDecision("");
      setNote("");
    } catch (err) { setError(err instanceof ApiError ? err.fields.note ?? err.message : errorMessage(err)); } finally { setBusy(false); }
  };
  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  if (!l) return <SkeletonDetail />;
  const groups = new Map<string, Variant[]>();
  l.fitment.forEach((v) => groups.set(`${v.make} ${v.model}`, [...(groups.get(`${v.make} ${v.model}`) ?? []), v]));
  return (
    <>
      <PageHeader title={l.title} subtitle={<>by <Link to={`/admin/sellers/${l.seller.id}`}>{l.seller.display_name}</Link> · {l.seller.city} · updated {relative(l.updated_at)}</>} back={{ to: "/admin/listings", label: "Listing review" }}
        actions={<>
          <Button icon={LuExternalLink} to={`/p/${l.id}`}>Preview</Button>
          {l.status === "pending" && <><Button variant="danger" onClick={() => setDecision("reject")}>Request changes</Button><Button variant="primary" busy={busy && decision === ""} onClick={() => void decide("approve")}>Approve</Button></>}
          {l.status === "active" && <Button variant="danger" onClick={() => setDecision("takedown")}>Take down</Button>}
        </>} />
      {l.seller.kyc_status !== "approved" && <div className="mb-4"><Alert kind="warn">This seller is <strong>{l.seller.kyc_status}</strong>; the listing stays hidden until the seller is approved.</Alert></div>}
      {l.moderation_note && <div className="mb-4"><Alert kind="info" title="Last review note">{l.moderation_note}</Alert></div>}
      <div className="grid-2">
        <div className="stack-lg">
          <Card title="Part" actions={<StatusBadge status={l.status} />} pad>
            <dl className="dl">
              <dt>Part number</dt><dd className="pn strong">{l.part_number}</dd>
              <dt>Cross-references</dt><dd className="pn">{l.oem_numbers.join(" · ") || "—"}</dd>
              <dt>Brand</dt><dd>{l.brand} {l.condition === "oem_genuine" && <Badge kind="oem">OEM genuine</Badge>}</dd>
              <dt>Category</dt><dd>{l.category}</dd>
              <dt>Price / MRP</dt><dd>{rupees(l.price_paise)} / {rupees(l.mrp_paise)} ({percentOff(l.price_paise, l.mrp_paise)}% off)</dd>
              <dt>Stock</dt><dd>{l.stock > 0 ? l.stock : "Out of stock"}</dd>
              <dt>Tax</dt><dd>HSN <span className="pn">{l.hsn_code}</span> · GST {l.gst_rate_bps / 100}%</dd>
              <dt>Warranty · weight</dt><dd>{warranty(l.warranty_months)} · {l.weight_grams} g</dd>
            </dl>
            {l.description && <p className="small mt-4 pre-line">{l.description}</p>}
          </Card>
          <Card title={l.is_universal ? "Fitment: universal" : `Fitment (${l.fitment.length} variants)`} pad>
            {l.is_universal ? <p className="muted">Marked as universal — check that the category really is universal (oils, fluids, bulbs).</p> : (
              <div className="stack" style={{ "--gap": "12px" }}>
                {Array.from(groups.entries()).map(([name, vs]) => (
                  <div key={name}><strong>{name}</strong><div className="small muted">{vs.map((v) => `${v.name} (${v.years}, ${v.fuel_label} ${v.transmission_label})`).join(" · ")}</div></div>
                ))}
              </div>
            )}
          </Card>
        </div>
        <div className="stack-lg">
          <Card title={`Photos (${l.images.length})`} pad>
            {l.images.length === 0 ? <p className="muted">No photos.</p> : <><img className="thumb-lg" src={l.images[0]!.url} alt="Main photo" /><div className="thumbs-row mt-2">{l.images.slice(1).map((i) => <img key={i.id} className="thumb-lg" src={i.thumb} alt="" />)}</div></>}
          </Card>
          <Card title="Same part number elsewhere">
            {l.same_part_number.length === 0 ? <p className="card__body muted">No other listing uses these numbers.</p> : (
              <ul className="queue">{l.same_part_number.map((x) => <li key={x.id}><Link to={`/admin/listings/${x.id}`}><span className="grow">{x.title}<span className="cell-sub">{x.seller}</span></span><StatusBadge status={x.status} /></Link></li>)}</ul>
            )}
          </Card>
        </div>
      </div>
      <Dialog open={decision === "reject" || decision === "takedown"} onClose={() => setDecision("")} title={decision === "reject" ? "Request changes" : "Take down this listing"}
        footer={<><Button variant="ghost" onClick={() => setDecision("")}>Back</Button><Button variant="danger" busy={busy} onClick={() => void decide(decision as "reject" | "takedown")}>{decision === "reject" ? "Send to seller" : "Take down"}</Button></>}>
        <Field label="What should the seller fix?" error={error} hint="The seller sees this note on the listing.">{(p) => <textarea className="textarea" {...p} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      </Dialog>
    </>
  );
}

/* ---------------- orders ---------------- */

interface OrderRow { id: number; number: string; created_at: string; total_paise: number; payment_method: string; payment_status: string; ship_city: string; buyer_email: string; buyer_name: string; statuses: string[]; seller_count: number; seller_names?: string | null; refunded_paise?: number }

export function AdminOrdersPage() {
  const [text, setText, params, update] = useSearchText();
  const status = params.get("status") ?? "";
  const seller = params.get("seller") ?? "";
  const page = Number(params.get("page") ?? 1) || 1;
  const q = useQuery<Paged<OrderRow> & { counts?: Record<string, number>; seller?: { id: number; display_name: string } | null }>("/api/admin/orders", { status, seller, q: params.get("q") ?? "", page }, { keepPrevious: true });
  const c = q.data?.counts ?? {};
  const d = q.data;
  return (
    <>
      <PageHeader title="Orders" actions={<RefreshButton onRefresh={async () => { await q.refresh(); invalidate("/api/admin/dashboard"); }} />} />
      <Card>
        <Tabs label="Shipment status" value={status} onChange={(s) => update({ status: s || null, page: null })}
          items={[{ value: "", label: "All", count: c.all }, { value: "to_ship", label: "To ship", count: c.to_ship }, { value: "shipped", label: "Shipped", count: c.shipped }, { value: "delivered", label: "Delivered", count: c.delivered }, { value: "returns", label: "Returns", count: c.returns }, { value: "cancelled", label: "Cancelled", count: c.cancelled }, { value: "unpaid", label: "Unpaid", count: c.unpaid },
            ...(status === "late" ? [{ value: "late", label: "Late to ship", count: c.late }] : [])]} />
        <SearchBar value={text} onChange={setText} placeholder="Order number, buyer name or email" />
        {(seller || status === "late") && (
          <div className="card__body chips">
            {seller && <span className="chip">Seller: {d?.seller?.display_name ?? `#${seller}`}<button type="button" aria-label="Show orders from every seller" onClick={() => update({ seller: null, page: null })}><LuX aria-hidden="true" /></button></span>}
            {status === "late" && <span className="chip">Not shipped 2 days after the order<button type="button" aria-label="Clear the late filter" onClick={() => update({ status: null, page: null })}><LuX aria-hidden="true" /></button></span>}
          </div>
        )}
        {!d && <SkeletonTable rows={6} cols={6} />}
        {d && d.items.length === 0 && <NoData />}
        {d && d.items.length > 0 && (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Order</th><th>Buyer</th><th>Sellers</th><th>Payment</th><th className="right">Total</th><th>Shipments</th></tr></thead>
            <tbody>{d.items.map((o) => (
              <tr key={o.id}>
                <td><Link to={`/admin/orders/${o.id}`} className="table-title pn">{o.number}</Link><span className="cell-sub">{dateTime(o.created_at)}</span></td>
                <td>{o.buyer_name}<span className="cell-sub">{o.buyer_email} · {o.ship_city}</span></td>
                <td>{o.seller_names ?? `${o.seller_count} ${o.seller_count === 1 ? "seller" : "sellers"}`}</td>
                <td><StatusBadge status={o.payment_status} /><span className="cell-sub">{o.payment_method === "cod" ? "COD" : "Online"}</span></td>
                <td className="right strong">{rupees(o.total_paise)}{(o.refunded_paise ?? 0) > 0 && <span className="cell-sub">{rupees(o.refunded_paise ?? 0)} refunded</span>}</td>
                <td><div className="row row--wrap" style={{ "--gap": "4px" }}>{o.statuses.map((s) => <StatusBadge key={s} status={s} />)}</div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {d && <Pagination page={d.page} pages={d.pages} total={d.total} perPage={d.per_page} onPage={(p) => update({ page: p > 1 ? p : null })} />}
      </Card>
    </>
  );
}

/** The admin order view adds the money side of every shipment. */
interface AdminFulfilment extends Fulfilment {
  commission_bps?: number; payout_reference?: string | null; payout_created_at?: string | null; payout_hold_note?: string | null; seller_net_paise?: number;
}
type AdminOrder = Omit<Order, "fulfilments"> & { fulfilments: AdminFulfilment[] };

function ShipmentMoney({ f }: { f: AdminFulfilment }) {
  const commission = f.commission_paise ?? 0;
  const tcs = f.tcs_paise ?? 0;
  const standing = !["cancelled", "returned", "pending_payment"].includes(f.status);
  const net = f.seller_net_paise ?? (standing ? f.items_paise + f.shipping_paise - commission - tcs : 0);
  const pct = f.commission_bps !== undefined ? ` (${f.commission_bps / 100}%)` : "";
  const payout = f.payout_id
    ? <>Paid in payout <span className="pn">{f.payout_reference ?? f.payout_id}</span>{f.payout_created_at ? ` on ${date(f.payout_created_at)}` : ""}</>
    : f.payout_hold_note ? <>On hold: {f.payout_hold_note}</>
    : f.status === "delivered" ? "Not paid yet" : null;
  return (
    <div>
      <MoneyRows rows={[
        { label: "Items", value: rupees(f.items_paise) },
        { label: "Delivery", value: rupees(f.shipping_paise) },
        { label: `Commission${pct}`, value: `− ${rupees(commission)}` },
        { label: "TCS", value: `− ${rupees(tcs)}` },
        f.refund_paise > 0 && { label: "Refunded to buyer", value: rupees(f.refund_paise), muted: true },
        { label: "Seller receives", value: standing ? rupees(net) : `Nothing (${f.status === "pending_payment" ? "unpaid" : f.status_label.toLowerCase()})`, total: true },
      ]} />
      {payout && <p className="xs muted mt-2">{payout}</p>}
    </div>
  );
}

export function AdminOrderPage({ id }: { id: number }) {
  const q = useQuery<AdminOrder>(`/api/admin/orders/${id}`);
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [cancelId, setCancelId] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const o = q.data;
  const act = async (fid: number, action: string, body: Record<string, string> = {}) => {
    setBusy(`${fid}-${action}`);
    try { await api.post(`/api/admin/fulfilments/${fid}/${action}`, body); q.reload(); invalidate("/api/admin/"); toast("Shipment updated."); setCancelId(null); setReason(""); }
    catch (err) { toast(errorMessage(err), "bad"); } finally { setBusy(""); }
  };
  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  if (!o) return <SkeletonDetail />;
  // The ship-to card already names the recipient; repeat the buyer's name only when it is someone else.
  const sameBuyer = (o.buyer?.name ?? "").trim().toLowerCase() === o.address.full_name.trim().toLowerCase();
  const buyerLine = o.buyer ? (sameBuyer ? o.buyer.email : `${o.buyer.name} (${o.buyer.email})`) : "";
  const discount = o.mechanic_discount_paise ?? 0;
  return (
    <>
      <PageHeader crumb={`Order ${o.number}`} title={<>Order <span className="pn">{o.number}</span></>} subtitle={`${dateTime(o.created_at)} · ${buyerLine}`} back={{ to: "/admin/orders", label: "Orders" }} actions={<RefreshButton onRefresh={() => q.refresh()} />} />
      <div className="grid-2">
        <div className="stack-lg">
          {o.fulfilments.map((f) => (
            <Card key={f.id} title={<h2>{f.seller.name}</h2>} actions={<StatusBadge status={f.status} />} pad>
              <div className="stack" style={{ "--gap": "16px" }}>
                {f.status !== "cancelled" && f.status !== "pending_payment" && <TrackingRoute status={f.status} events={f.events} />}
                <ul className="review-lines boxed">
                  {f.items.map((i) => <li key={i.id}><span className="grow"><span className="strong">{i.title}</span><span className="small muted"> · <span className="pn">{i.part_number}</span></span></span><span className="nowrap">{i.quantity} × {rupees(i.unit_price_paise)}</span></li>)}
                </ul>
                <ShipmentMoney f={f} />
                {f.cancel_reason && <Alert kind="bad" title="Cancelled">{f.cancel_reason}</Alert>}
                {f.return_reason && <Alert kind="warn" title="Return reason">{f.return_reason}</Alert>}
                {f.return_pickup && <Alert kind="info" title={f.return_pickup.received_at ? "Return parcel delivered to the seller" : "Return pickup booked"}>{f.return_pickup.carrier} · <span className="pn">{f.return_pickup.awb}</span>{f.return_pickup.status ? ` · ${f.return_pickup.status}` : ""}</Alert>}
                <div className="row row--wrap">
                  {f.invoice_number && <a className="btn btn--secondary btn--sm" href={`/api/admin/fulfilments/${f.id}/invoice.pdf`} download><LuDownload aria-hidden="true" /> Invoice <span className="pn">{f.invoice_number}</span></a>}
                  {f.status === "shipped" && <Button size="sm" busy={busy === `${f.id}-deliver`} onClick={() => void act(f.id, "deliver")}>Mark delivered</Button>}
                  {f.status === "return_requested" && <>{!f.return_pickup && <Button size="sm" busy={busy === `${f.id}-book_return_pickup`} onClick={() => void act(f.id, "book_return_pickup")}>Book return pickup</Button>}<Button size="sm" variant="primary" busy={busy === `${f.id}-accept_return`} onClick={() => void act(f.id, "accept_return")}>Accept return</Button><Button size="sm" onClick={() => void act(f.id, "reject_return", { reason: "Declined after admin review." })}>Decline return</Button></>}
                  {(f.status === "placed" || f.status === "packed") && <Button size="sm" variant="danger" onClick={() => setCancelId(f.id)}>Cancel shipment</Button>}
                </div>
                <details className="history"><summary className="small">Event history</summary><ul className="events">{f.events.map((e, i) => <li key={i}><span className="muted">{dateTime(e.created_at)}</span><span><strong>{e.label}</strong>{e.note ? ` — ${e.note}` : ""}</span></li>)}</ul></details>
              </div>
            </Card>
          ))}
        </div>
        <div className="stack-lg">
          <Card title="Payment" pad>
            <SummaryRows rows={[
              ...(discount > 0 ? [
                { label: "Items at list price", value: rupees(o.items_paise + discount) },
                { label: `Mechanic discount${o.mechanic_tier ? ` (Tier ${o.mechanic_tier})` : ""}`, value: `− ${rupees(discount)}` },
              ] : [{ label: "Items", value: rupees(o.items_paise) }]),
              { label: "Delivery", value: rupees(o.shipping_paise) },
              { label: "GST included", value: rupees(o.gst_paise), muted: true },
            ]} total={{ label: "Total", value: rupees(o.total_paise) }} />
            {o.fulfilments.some((f) => f.refund_paise > 0) && <p className="small muted mt-2">Refunded: {rupees(o.fulfilments.reduce((n, f) => n + f.refund_paise, 0))}</p>}
            <div className="mt-3"><StatusBadge status={o.payment_status} /></div>
            {o.payments && o.payments.length > 0 && <ul className="events mt-3">{o.payments.map((p) => <li key={p.intent_id}><span className="muted">{dateTime(p.created_at)}</span><span>{p.provider} · {rupees(p.amount_paise)} · <strong>{p.status}</strong></span></li>)}</ul>}
          </Card>
          <Card title="Ship to" pad><p className="small"><strong>{o.address.full_name}</strong><br />{o.address.line1}{o.address.line2 ? `, ${o.address.line2}` : ""}<br />{o.address.city}, {o.address.state} {o.address.pincode}<br />{o.address.phone}</p>{o.vehicle_label && <p className="small muted mt-2">For {o.vehicle_label}</p>}</Card>
        </div>
      </div>
      <Dialog open={cancelId !== null} onClose={() => setCancelId(null)} title="Cancel shipment" footer={<><Button variant="ghost" onClick={() => setCancelId(null)}>Back</Button><Button variant="danger" busy={busy.endsWith("cancel")} onClick={() => cancelId && void act(cancelId, "cancel", { reason })}>Cancel shipment</Button></>}>
        <Field label="Reason (shown to buyer and seller)">{(p) => <textarea className="textarea" {...p} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </Dialog>
    </>
  );
}

/* ---------------- settings ---------------- */

interface Settings {
  commission_bps: number; shipping_fee_paise: number; free_shipping_threshold_paise: number; return_window_days: number;
  mechanic_t1_discount_bps: number; mechanic_t1_commission_bps: number; mechanic_t2_discount_bps: number; mechanic_t2_commission_bps: number;
  deposit_target_paise: number; deposit_rate_bps: number;
}

export function SettingsPage() {
  const q = useQuery<Settings>("/api/admin/settings");
  const toast = useToast();
  const [form, setForm] = useState({ commission: "", fee: "", threshold: "", days: "", t1d: "", t1c: "", t2d: "", t2c: "", depTarget: "", depRate: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const { changed, reset } = useChanged(form);
  useEffect(() => {
    if (!q.data) return;
    const next = { commission: String(q.data.commission_bps / 100), fee: paiseToInput(q.data.shipping_fee_paise), threshold: paiseToInput(q.data.free_shipping_threshold_paise), days: String(q.data.return_window_days), t1d: String(q.data.mechanic_t1_discount_bps / 100), t1c: String(q.data.mechanic_t1_commission_bps / 100), t2d: String(q.data.mechanic_t2_discount_bps / 100), t2c: String(q.data.mechanic_t2_commission_bps / 100), depTarget: paiseToInput(q.data.deposit_target_paise), depRate: String(q.data.deposit_rate_bps / 100) };
    setForm(next);
    reset(next);
  }, [q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    const fee = parseRupees(form.fee);
    const threshold = parseRupees(form.threshold);
    const commission = Math.round(Number(form.commission) * 100);
    const bps = (v: string) => Math.round(Number(v) * 100);
    const tiers = { mechanic_t1_discount_bps: bps(form.t1d), mechanic_t1_commission_bps: bps(form.t1c), mechanic_t2_discount_bps: bps(form.t2d), mechanic_t2_commission_bps: bps(form.t2c) };
    const depTarget = parseRupees(form.depTarget);
    const deposit = { deposit_target_paise: depTarget ?? 0, deposit_rate_bps: bps(form.depRate) };
    if (depTarget === null || !Number.isFinite(deposit.deposit_rate_bps)) { toast("Enter valid deposit numbers.", "bad"); return; }
    if (fee === null || threshold === null || !Number.isFinite(commission) || Object.values(tiers).some((v) => !Number.isFinite(v))) { toast("Enter valid numbers.", "bad"); return; }
    setBusy(true);
    setErrors({});
    try { q.mutate(await api.put<Settings>("/api/admin/settings", { commission_bps: commission, shipping_fee_paise: fee, free_shipping_threshold_paise: threshold, return_window_days: Number(form.days), ...tiers, ...deposit })); toast("Settings saved. They apply to new orders."); }
    catch (err) { if (err instanceof ApiError) setErrors(err.fields); toast(errorMessage(err), "bad"); } finally { setBusy(false); }
  };
  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  return (
    <>
      <PageHeader title="Marketplace settings" subtitle="Changes apply to orders placed after saving. Existing orders keep the rates they were placed with." />
      {!q.data && <Card pad><div className="measure"><SkeletonForm fields={4} /></div></Card>}
      {q.data && <Card pad>
        <form className="form-grid measure" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Field label="Commission (%)" error={errors.commission_bps} hint="Charged on item value, per seller shipment. Max 30%.">{(p) => <input className="input" {...p} inputMode="decimal" value={form.commission} onChange={(e) => setForm({ ...form, commission: e.target.value })} />}</Field>
          <Field label="Return window (days)" error={errors.return_window_days} hint="Also the hold period before payout.">{(p) => <input className="input" {...p} inputMode="numeric" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value.replace(/\D/g, "") })} />}</Field>
          <Field label="Delivery fee per shipment (₹)" error={errors.shipping_fee_paise}>{(p) => <input className="input" {...p} inputMode="decimal" value={form.fee} onChange={(e) => setForm({ ...form, fee: e.target.value })} />}</Field>
          <Field label="Free delivery from (₹ per seller)" error={errors.free_shipping_threshold_paise}>{(p) => <input className="input" {...p} inputMode="decimal" value={form.threshold} onChange={(e) => setForm({ ...form, threshold: e.target.value })} />}</Field>
          <div className="span-2 settings-tiers">
            <h2>Mechanic tiers</h2>
            <p className="small muted">A mechanic pays the listed price less the tier's discount. On those orders the seller is charged the tier's commission instead of the standard one, so a bigger discount with a smaller commission leaves the seller's share about the same.</p>
          </div>
          <Field label="Tier 1 — mechanic's discount (%)" error={errors.mechanic_t1_discount_bps}>{(p) => <input className="input" {...p} inputMode="decimal" value={form.t1d} onChange={(e) => setForm({ ...form, t1d: e.target.value })} />}</Field>
          <Field label="Tier 1 — commission from seller (%)" error={errors.mechanic_t1_commission_bps}>{(p) => <input className="input" {...p} inputMode="decimal" value={form.t1c} onChange={(e) => setForm({ ...form, t1c: e.target.value })} />}</Field>
          <Field label="Tier 2 — mechanic's discount (%)" error={errors.mechanic_t2_discount_bps} hint="The higher tier: usually a bigger discount.">{(p) => <input className="input" {...p} inputMode="decimal" value={form.t2d} onChange={(e) => setForm({ ...form, t2d: e.target.value })} />}</Field>
          <Field label="Tier 2 — commission from seller (%)" error={errors.mechanic_t2_commission_bps} hint="Usually a smaller commission.">{(p) => <input className="input" {...p} inputMode="decimal" value={form.t2c} onChange={(e) => setForm({ ...form, t2c: e.target.value })} />}</Field>
          <div className="span-2 settings-tiers">
            <h2>Seller security deposit</h2>
            <p className="small muted">Partzit keeps a share of each seller payout until the seller's deposit reaches the amount below. Warranty refunds that Partzit pays to buyers come out of it. If refunds go past the deposit, the seller's next payouts pay it back first.</p>
          </div>
          <Field label="Deposit per seller (₹)" error={errors.deposit_target_paise} hint="0 turns the deposit off.">{(p) => <input className="input" {...p} inputMode="decimal" value={form.depTarget} onChange={(e) => setForm({ ...form, depTarget: e.target.value })} />}</Field>
          <Field label="Kept from each payout (%)" error={errors.deposit_rate_bps} hint="Until the deposit is full. 100 = keep the whole payout.">{(p) => <input className="input" {...p} inputMode="decimal" value={form.depRate} onChange={(e) => setForm({ ...form, depRate: e.target.value })} />}</Field>
          <div className="span-2"><Button type="submit" variant="primary" busy={busy} disabled={!changed}>Save settings</Button></div>
        </form>
      </Card>}
    </>
  );
}
