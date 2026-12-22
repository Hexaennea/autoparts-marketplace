// Warranty claims for all three sides: the buyer files a claim from an order and follows it, the
// seller replaces / refunds / declines it, and Partzit support (admin) decides escalated claims.
import { useRef, useState } from "react";
import { LuCamera, LuX } from "react-icons/lu";
import { api, ApiError, errorMessage } from "../lib/api";
import { date, dateTime, rupees } from "../lib/format";
import { invalidate, useQuery } from "../lib/query";
import { Link } from "../lib/router";
import type { Order, OrderItem, Paged, WarrantyClaim, WarrantyStatus } from "../lib/types";
import { useToast } from "../state/app";
import { FALLBACK_ART } from "../ui/commerce";
import { Alert, Badge, Button, Card, Dialog, Empty, ErrorState, Field, PageHeader, Pagination, SkeletonDetail, SkeletonTable, Tabs } from "../ui/core";

const KIND: Record<WarrantyStatus, "ok" | "warn" | "bad" | "info" | undefined> = {
  open: "warn", replacing: "info", replaced: "ok", refunded: "ok", declined: "bad", escalated: "warn", closed: undefined,
};

export function ClaimBadge({ status, label }: { status: WarrantyStatus; label: string }) {
  return <Badge kind={KIND[status]}>{label}</Badge>;
}

const CARRIERS = ["Delhivery", "Blue Dart", "DTDC", "Ekart", "Xpressbees", "Shadowfax", "India Post"];

// ---- buyer: file a claim -----------------------------------------------------------------------------------

/** Under an order line: warranty end date, "Claim warranty", or the claim in progress. */
export function WarrantyLine({ order, item, onChange }: { order: Order; item: OrderItem; onChange: (o: Order) => void }) {
  const [open, setOpen] = useState(false);
  if (!item.warranty_months) return null;
  const until = item.warranty_until;
  const expired = until ? new Date(until).getTime() < Date.now() : false;
  return (
    <div className="warranty-line small">
      {until
        ? <span className="muted">{expired ? "Warranty ended" : "Warranty till"} {date(until)}</span>
        : <span className="muted">{item.warranty_months}-month warranty from delivery</span>}
      {item.warranty_claim && (
        <Link to={`/account/warranty/${item.warranty_claim.id}`} className="warranty-line__claim">
          Claim {item.warranty_claim.ref}: {item.warranty_claim.label}
        </Link>
      )}
      {item.can_claim_warranty && <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Claim warranty</Button>}
      {open && (
        <ClaimDialog order={order} item={item} onClose={() => setOpen(false)}
          onDone={async () => { setOpen(false); onChange(await api.get<Order>(`/api/orders/${order.id}`)); invalidate("/api/warranty"); }} />
      )}
    </div>
  );
}

function ClaimDialog({ order, item, onClose, onDone }: { order: Order; item: OrderItem; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [problem, setProblem] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [photos, setPhotos] = useState<{ id: number; thumb: string }[]>([]);
  const [uploading, setUploading] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const add = async (files: FileList) => {
    const room = 5 - photos.length;
    for (const file of Array.from(files).slice(0, room)) {
      setUploading((n) => n + 1);
      try {
        const p = await api.upload<{ id: number; thumb: string }>("/api/warranty/photos", file);
        setPhotos((list) => [...list, { id: p.id, thumb: p.thumb }]);
      } catch (err) { toast(errorMessage(err), "bad"); } finally { setUploading((n) => n - 1); }
    }
  };
  const submit = async () => {
    setBusy(true);
    setErrors({});
    try {
      await api.post(`/api/orders/${order.id}/items/${item.id}/warranty`, { problem, quantity, photo_ids: photos.map((p) => p.id) });
      toast("Claim sent. The seller usually replies within 3 days.");
      onDone();
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields);
      toast(errorMessage(err), "bad");
    } finally { setBusy(false); }
  };
  const ready = problem.trim().length >= 15 && photos.length > 0 && uploading === 0;
  return (
    <Dialog open onClose={onClose} title="Claim warranty" wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" busy={busy} disabled={!ready} onClick={() => void submit()}>Send claim</Button></>}>
      <div className="stack">
        <p className="small"><strong>{item.title}</strong> · <span className="pn">{item.part_number}</span> · sold by the shop on order <span className="pn">{order.number}</span></p>
        <Field label="What's wrong with the part?" error={errors.problem} hint="When it started and what happens. At least 15 characters.">
          {(p) => <textarea className="textarea" {...p} rows={4} maxLength={1000} value={problem} onChange={(e) => setProblem(e.target.value)} />}
        </Field>
        {item.quantity > 1 && (
          <Field label="How many are faulty?" error={errors.quantity}>
            {(p) => <select className="select" {...p} value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} style={{ maxWidth: 120 }}>
              {Array.from({ length: item.quantity }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>}
          </Field>
        )}
        <div>
          <div className="field__label">Photos of the part <span className="muted">(1 to 5)</span></div>
          <div className="claim-photos">
            {photos.map((p) => (
              <span key={p.id} className="claim-photos__item">
                <img src={p.thumb} alt="" />
                <button type="button" aria-label="Remove photo" onClick={() => setPhotos((l) => l.filter((x) => x.id !== p.id))}><LuX /></button>
              </span>
            ))}
            {photos.length < 5 && (
              <button type="button" className="claim-photos__add" onClick={() => input.current?.click()} disabled={uploading > 0}>
                <LuCamera aria-hidden="true" />{uploading ? "Uploading…" : "Add photo"}
              </button>
            )}
          </div>
          {errors.photo_ids && <p className="field__error">{errors.photo_ids}</p>}
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { if (e.target.files) void add(e.target.files); e.target.value = ""; }} />
        </div>
        <p className="xs muted">The seller checks the photos and either sends a replacement, refunds the part or explains why it isn't covered. Keep the faulty part: the seller may ask for it back. If you disagree with the answer, you can ask Partzit support.</p>
      </div>
    </Dialog>
  );
}

// ---- shared claim view ---------------------------------------------------------------------------------------

function ClaimView({ c, perspective }: { c: WarrantyClaim; perspective: "buyer" | "seller" | "admin" }) {
  const sellerWord = perspective === "seller" ? "You" : c.seller.name;
  return (
    <div className="grid-2">
      <div className="stack-lg">
        <Card title="Problem reported" pad>
          <p className="claim-problem">{c.problem}</p>
          {c.photos.length > 0 && (
            <div className="claim-photos mt-4">
              {c.photos.map((p, i) => <a key={i} href={p.url} target="_blank" rel="noopener noreferrer" className="claim-photos__item"><img src={p.thumb} alt={`Photo ${i + 1}`} /></a>)}
            </div>
          )}
          <p className="xs muted mt-2">Filed {dateTime(c.created_at)}</p>
        </Card>
        <Card title="What happened" pad>
          <ul className="events">
            <li><span className="muted">{dateTime(c.created_at)}</span><span><strong>Claim filed</strong></span></li>
            {c.seller_note && <li><span className="muted">{c.responded_at ? dateTime(c.responded_at) : ""}</span><span><strong>{sellerWord === "You" ? "Your note" : `${sellerWord} wrote`}</strong> — {c.seller_note}</span></li>}
            {c.escalation_reason && <li><span /><span><strong>Sent to Partzit support</strong> — {c.escalation_reason}</span></li>}
            {c.admin_note && <li><span /><span><strong>Partzit support</strong> — {c.admin_note}</span></li>}
            {c.status === "refunded" && <li><span className="muted">{c.resolved_at ? dateTime(c.resolved_at) : ""}</span><span><strong>Refunded {rupees(c.refund_paise)}</strong>{c.refund_reference ? ` — ${c.refund_reference}` : ""}</span></li>}
            {c.replacement && <li><span className="muted">{c.resolved_at ? dateTime(c.resolved_at) : ""}</span><span><strong>Replacement shipped</strong> — {c.replacement.carrier} · <span className="pn">{c.replacement.tracking_number}</span></span></li>}
          </ul>
        </Card>
      </div>
      <div className="stack-lg">
        <Card title="Part" pad>
          <div className="row" style={{ "--gap": "14px", alignItems: "flex-start" }}>
            <img src={c.item.image ?? FALLBACK_ART} alt="" width={64} height={64} className="claim-thumb" />
            <div className="small">
              <div className="micro">{c.item.brand}</div>
              <div className="strong">{c.item.title}</div>
              <div className="muted"><span className="pn">{c.item.part_number}</span> · SKU {c.item.sku}</div>
              <div>{c.quantity} × {rupees(c.item.unit_price_paise)} = <strong>{rupees(c.claim_value_paise)}</strong></div>
            </div>
          </div>
          <dl className="dl mt-4">
            <dt>Order</dt><dd>{perspective === "buyer" ? <Link to={`/orders/${c.order.id}`} className="pn">{c.order.number}</Link> : perspective === "admin" ? <Link to={`/admin/orders/${c.order.id}`} className="pn">{c.order.number}</Link> : <span className="pn">{c.order.number}</span>}</dd>
            <dt>Payment</dt><dd>{c.order.payment_method === "cod" ? "Cash on delivery" : "Paid online"}</dd>
            <dt>Delivered</dt><dd>{date(c.delivered_at)}</dd>
            <dt>Warranty</dt><dd>{c.warranty_months} months{c.warranty_until ? `, till ${date(c.warranty_until)}` : ""}</dd>
            {perspective !== "seller" && <><dt>Seller</dt><dd>{c.seller.name}{c.seller_phone ? ` · ${c.seller_phone}` : ""}</dd></>}
            {c.buyer && <><dt>Buyer</dt><dd>{c.buyer.name}{c.buyer.phone ? ` · ${c.buyer.phone}` : ""}{c.buyer.email ? ` · ${c.buyer.email}` : ""}</dd></>}
          </dl>
          {c.payout && <p className="xs muted mt-2">Seller payout for this shipment: {c.payout.paid ? "already paid." : c.payout.hold_note ? `on hold (${c.payout.hold_note}).` : "not held."}</p>}
        </Card>
      </div>
    </div>
  );
}

/** Seller and admin: replace / refund / decline, and the replacement tracking number. */
function DecisionBar({ c, base, onChange }: { c: WarrantyClaim; base: string; onChange: (c: WarrantyClaim) => void }) {
  const toast = useToast();
  const [dialog, setDialog] = useState<"" | "replace" | "refund" | "decline" | "ship_replacement">("");
  const [form, setForm] = useState({ note: "", refund_reference: "", carrier: "Delhivery", tracking_number: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const has = (a: string) => c.actions.includes(a);
  const admin = base.startsWith("/api/admin");
  const online = c.order.payment_method !== "cod";
  if (!c.actions.length) return null;

  const send = async () => {
    setBusy(true);
    setErrors({});
    try {
      const body: Record<string, string> = { note: form.note };
      if (dialog === "refund" && !online) body.refund_reference = form.refund_reference;
      if (dialog === "ship_replacement") { body.carrier = form.carrier; body.tracking_number = form.tracking_number; }
      onChange(await api.post<WarrantyClaim>(`${base}/${c.id}/${dialog}`, body));
      invalidate(base);
      toast({ replace: "Replacement approved. Ship it and enter the tracking number.", refund: "Refund recorded.", decline: admin ? "Claim closed." : "Claim declined.", ship_replacement: "Replacement marked as shipped." }[dialog as string] ?? "Saved.");
      setDialog("");
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields);
      toast(errorMessage(err), "bad");
    } finally { setBusy(false); }
  };

  const titles = { replace: "Send a replacement", refund: `Refund ${rupees(c.claim_value_paise)}`, decline: admin ? "Close the claim" : "Decline the claim", ship_replacement: "Replacement shipped" };
  const ready = dialog === "decline" ? form.note.trim().length >= 5
    : dialog === "ship_replacement" ? form.tracking_number.trim().length >= 6
    : dialog === "refund" && !online ? form.refund_reference.trim().length > 0 : true;
  return (
    <>
      <div className="row row--wrap" style={{ "--gap": "8px" }}>
        {has("ship_replacement") && <Button variant="primary" onClick={() => setDialog("ship_replacement")}>Enter replacement tracking</Button>}
        {has("replace") && <Button variant="primary" onClick={() => setDialog("replace")}>Send replacement</Button>}
        {has("refund") && <Button onClick={() => setDialog("refund")}>Refund</Button>}
        {has("decline") && <Button variant="danger" onClick={() => setDialog("decline")}>{admin ? "Close claim" : "Decline"}</Button>}
      </div>
      <Dialog open={dialog !== ""} onClose={() => setDialog("")} title={dialog ? titles[dialog] : ""}
        footer={<><Button variant="ghost" onClick={() => setDialog("")}>Back</Button><Button variant={dialog === "decline" ? "danger" : "primary"} busy={busy} disabled={!ready} onClick={() => void send()}>{dialog ? titles[dialog] : ""}</Button></>}>
        <div className="stack">
          {dialog === "replace" && <p className="small">{admin ? "The seller will be asked to ship" : "You ship"} a new {c.item.title} to the buyer at no extra cost to them. After shipping, enter the tracking number here.</p>}
          {dialog === "refund" && (online
            ? <p className="small">{rupees(c.claim_value_paise)} goes back to the buyer's original payment through Razorpay. The amount is taken from the seller's security deposit.</p>
            : <>
                <p className="small">This was a cash on delivery order. {admin
                  ? <>Pay {rupees(c.claim_value_paise)} back to the buyer from Partzit's account by UPI or bank transfer, then enter the reference. The amount is taken from the seller's security deposit.</>
                  : <>Pay {rupees(c.claim_value_paise)} back to the buyer yourself by UPI or bank transfer, then enter the reference. Nothing is taken from your deposit.</>}</p>
                <Field label="UPI / bank transfer reference" error={errors.refund_reference}>{(p) => <input className="input pn" {...p} maxLength={80} value={form.refund_reference} onChange={(e) => setForm({ ...form, refund_reference: e.target.value })} />}</Field>
              </>)}
          {dialog === "ship_replacement" && (
            <>
              <Field label="Courier" error={errors.carrier}>{(p) => <select className="select" {...p} value={form.carrier} onChange={(e) => setForm({ ...form, carrier: e.target.value })}>{CARRIERS.map((x) => <option key={x}>{x}</option>)}</select>}</Field>
              <Field label="Tracking / AWB number" error={errors.tracking_number} hint="6–40 letters or numbers">{(p) => <input className="input pn" {...p} maxLength={40} value={form.tracking_number} onChange={(e) => setForm({ ...form, tracking_number: e.target.value.replace(/[^A-Za-z0-9-]/g, "") })} />}</Field>
            </>
          )}
          {dialog !== "ship_replacement" && (
            <Field label={dialog === "decline" ? "Reason the buyer will see" : "Note for the buyer"} optional={dialog !== "decline"} error={errors.note}>
              {(p) => <textarea className="textarea" {...p} rows={3} maxLength={1000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />}
            </Field>
          )}
          {dialog === "decline" && !admin && <p className="xs muted">The buyer can ask Partzit support to review a decline. Support makes the final decision.</p>}
        </div>
      </Dialog>
    </>
  );
}

// ---- lists ----------------------------------------------------------------------------------------------------

type ListData = Paged<WarrantyClaim> & { counts: { active: number; open: number; escalated: number } };

function ClaimsTable({ data, linkBase, showSeller, onPage }: { data: ListData; linkBase: string; showSeller: boolean; onPage: (p: number) => void }) {
  return (
    <>
      <div className="table-wrap"><table className="table">
        <thead><tr><th>Claim</th><th>Part</th>{showSeller && <th>Seller</th>}<th>Filed</th><th>Status</th></tr></thead>
        <tbody>{data.items.map((c) => (
          <tr key={c.id}>
            <td><Link to={`${linkBase}/${c.id}`} className="strong pn">{c.ref}</Link><span className="cell-sub">Order {c.order.number}</span></td>
            <td>{c.item.title}<span className="cell-sub">{c.quantity} × {rupees(c.item.unit_price_paise)}</span></td>
            {showSeller && <td>{c.seller.name}</td>}
            <td className="nowrap">{date(c.created_at)}</td>
            <td><ClaimBadge status={c.status} label={c.status_label} />{c.overdue && <span className="cell-sub bad-text">No reply for 3+ days</span>}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <Pagination page={data.page} pages={data.pages} total={data.total} perPage={data.per_page} onPage={onPage} />
    </>
  );
}

// ---- buyer pages ----------------------------------------------------------------------------------------------

export function MyClaimsPage() {
  const [page, setPage] = useState(1);
  const q = useQuery<ListData>("/api/warranty", { page }, { keepPrevious: true });
  return (
    <div className="container page">
      <PageHeader title="Warranty claims" subtitle="Parts you reported as faulty. To start a claim, open the order and press Claim warranty next to the part." back={{ to: "/orders", label: "Orders" }} />
      {q.error && <ErrorState message={q.error.message} onRetry={q.reload} />}
      {!q.data && !q.error && <Card><SkeletonTable rows={3} cols={4} /></Card>}
      {q.data && q.data.items.length === 0 && <Empty title="No warranty claims">If a part stops working while under warranty, open the order and press Claim warranty.</Empty>}
      {q.data && q.data.items.length > 0 && <Card><ClaimsTable data={q.data} linkBase="/account/warranty" showSeller onPage={setPage} /></Card>}
    </div>
  );
}

export function MyClaimPage({ id }: { id: number }) {
  const q = useQuery<WarrantyClaim>(`/api/warranty/${id}`);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const c = q.data;
  if (q.error) return <div className="container page"><ErrorState message={q.error.message} onRetry={q.reload} /></div>;
  if (!c) return <SkeletonDetail container />;
  const escalate = async () => {
    setBusy(true);
    try { q.mutate(await api.post<WarrantyClaim>(`/api/warranty/${c.id}/escalate`, { reason })); invalidate("/api/warranty"); setOpen(false); toast("Sent to Partzit support. We'll get back to you."); }
    catch (err) { toast(errorMessage(err), "bad"); } finally { setBusy(false); }
  };
  return (
    <div className="container page">
      <PageHeader crumb={`Claim ${c.ref}`} title={<>Warranty claim <span className="pn">{c.ref}</span></>} subtitle={c.item.title} back={{ to: "/account/warranty", label: "Warranty claims" }} actions={<ClaimBadge status={c.status} label={c.status_label} />} />
      <div className="mb-4"><BuyerStatus c={c} onEscalate={() => setOpen(true)} /></div>
      <ClaimView c={c} perspective="buyer" />
      <Dialog open={open} onClose={() => setOpen(false)} title="Ask Partzit support"
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Back</Button><Button variant="primary" busy={busy} disabled={reason.trim().length < 15} onClick={() => void escalate()}>Send to support</Button></>}>
        <Field label="Why do you disagree with the seller?" hint="At least 15 characters. Support sees your photos and the seller's reason.">
          {(p) => <textarea className="textarea" {...p} rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
      </Dialog>
    </div>
  );
}

function BuyerStatus({ c, onEscalate }: { c: WarrantyClaim; onEscalate: () => void }) {
  switch (c.status) {
    case "open": return <Alert kind="info" title="Waiting for the seller">{c.seller.name} usually replies within 3 days. We remind them if they don't.</Alert>;
    case "replacing": return <Alert kind="info" title="Replacement approved">A new part is being sent to you. The tracking number shows here once it ships.</Alert>;
    case "replaced": return <Alert kind="ok" title="Replacement shipped">{c.replacement ? `${c.replacement.carrier} · ${c.replacement.tracking_number}` : ""}</Alert>;
    case "refunded": return <Alert kind="ok" title={`${rupees(c.refund_paise)} refunded`}>{c.order.payment_method === "cod" ? `Paid back to you: ${c.refund_reference ?? ""}` : "It reaches your original payment method in 5–7 working days."}</Alert>;
    case "declined": return <Alert kind="bad" title="The seller declined this claim" action={c.can_escalate ? <Button size="sm" onClick={onEscalate}>Ask Partzit support</Button> : undefined}>{c.seller_note}</Alert>;
    case "escalated": return <Alert kind="warn" title="With Partzit support">Support is reviewing the claim and will decide. You'll get a notification.</Alert>;
    case "closed": return <Alert kind="bad" title="Closed by Partzit support">{c.admin_note}</Alert>;
  }
}

// ---- seller and admin pages ------------------------------------------------------------------------------------

export function PortalClaimsPage({ side }: { side: "seller" | "admin" }) {
  const [tab, setTab] = useState<string>(side === "admin" ? "escalated" : "active");
  const [page, setPage] = useState(1);
  const api_ = side === "admin" ? "/api/admin/warranty" : "/api/seller/warranty";
  const q = useQuery<ListData>(api_, { status: tab, page }, { keepPrevious: true });
  const tabs = side === "admin"
    ? [{ value: "escalated", label: "Needs decision", count: q.data?.counts.escalated }, { value: "open", label: "Waiting for seller" }, { value: "active", label: "All open" }, { value: "done", label: "Finished" }]
    : [{ value: "active", label: "Open", count: q.data?.counts.active }, { value: "done", label: "Finished" }, { value: "all", label: "All" }];
  return (
    <>
      <PageHeader title="Warranty claims" subtitle={side === "seller" ? "Buyers report faulty parts here. Reply within 3 days: send a replacement, refund, or explain why it isn't covered." : "Escalated claims need your decision. Unanswered claims alert you after 3 days."} />
      <Card>
        <div className="toolbar"><Tabs value={tab} onChange={(v) => { setTab(v); setPage(1); }} items={tabs} label="Claim status" /></div>
        {q.error && <ErrorState message={q.error.message} onRetry={q.reload} />}
        {!q.data && !q.error && <SkeletonTable rows={4} cols={5} />}
        {q.data && q.data.items.length === 0 && <Empty title="No data found">No warranty claims in this list.</Empty>}
        {q.data && q.data.items.length > 0 && <ClaimsTable data={q.data} linkBase={`/${side}/warranty`} showSeller={side === "admin"} onPage={setPage} />}
      </Card>
    </>
  );
}

export function PortalClaimPage({ side, id }: { side: "seller" | "admin"; id: number }) {
  const base = side === "admin" ? "/api/admin/warranty" : "/api/seller/warranty";
  const q = useQuery<WarrantyClaim>(`${base}/${id}`);
  const c = q.data;
  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  if (!c) return <SkeletonDetail />;
  return (
    <>
      <PageHeader crumb={c.ref} title={<>Warranty claim <span className="pn">{c.ref}</span></>} subtitle={`${c.item.title} · order ${c.order.number}`}
        back={{ to: `/${side}/warranty`, label: "Warranty claims" }} actions={<ClaimBadge status={c.status} label={c.status_label} />} />
      {c.status === "escalated" && <div className="mb-4"><Alert kind="warn" title={side === "admin" ? "The buyer disagrees with the seller" : "Sent to Partzit support"}>{c.escalation_reason}</Alert></div>}
      {c.overdue && <div className="mb-4"><Alert kind="bad" title="No reply for 3 days or more">{side === "seller" ? "Please answer this claim today." : "The seller hasn't answered. You can decide instead."}</Alert></div>}
      {c.actions.length > 0 && <div className="mb-4"><DecisionBar c={c} base={base} onChange={q.mutate} /></div>}
      <ClaimView c={c} perspective={side} />
    </>
  );
}
