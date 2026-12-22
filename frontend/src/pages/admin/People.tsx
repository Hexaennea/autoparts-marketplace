import { type ReactNode, useEffect, useState } from "react";
import { AdminDepositCard } from "../Deposit";
import { LuSearch } from "react-icons/lu";
import { api, ApiError, errorMessage } from "../../lib/api";
import { date, dateTime, relative, rupees } from "../../lib/format";
import { invalidate, useDebounced, useQuery } from "../../lib/query";
import { Link, useSearchParams } from "../../lib/router";
import type { Paged } from "../../lib/types";
import { useAuth, useToast } from "../../state/app";
import { StatusBadge } from "../../ui/commerce";
import { Badge, Button, Card, Dialog, ErrorState, Field, NoData, PageHeader, Pagination, SkeletonDetail, SkeletonTable, Tabs } from "../../ui/core";

/** Search box bound to ?q= with debounce. */
export function useSearchText(): [string, (v: string) => void, URLSearchParams, (n: Record<string, string | number | null>) => void] {
  const [params, update] = useSearchParams();
  const [text, setText] = useState(params.get("q") ?? "");
  const q = useDebounced(text, 300);
  useEffect(() => { if ((params.get("q") ?? "") !== q) update({ q: q || null, page: null }); }, [q, params, update]);
  return [text, setText, params, update];
}

export function SearchBar({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return <div className="toolbar"><div className="input-group"><LuSearch aria-hidden="true" /><input className="input" type="search" placeholder={placeholder} aria-label={placeholder} value={value} onChange={(e) => onChange(e.target.value)} /></div></div>;
}

/** One line of a money breakdown. `sub` lines are parts of the line above; `total` closes the list. */
export interface MoneyRow { label: ReactNode; value: ReactNode; sub?: boolean; total?: boolean; muted?: boolean }

/** Label-left, amount-right breakdown used wherever a total is shown with its parts. */
export function MoneyRows({ rows }: { rows: (MoneyRow | false | null | undefined)[] }) {
  return (
    <dl className="money">
      {rows.filter((r): r is MoneyRow => Boolean(r)).map((r, i) => (
        <div key={i} className={[r.sub && "is-sub", r.total && "is-total", r.muted && "is-muted"].filter(Boolean).join(" ")}>
          <dt>{r.label}</dt><dd>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Shipment statuses in the order a shipment moves through them. */
export const SHIPMENT_ORDER = ["placed", "packed", "shipped", "delivered", "return_requested", "returned", "cancelled"];

/* ---------------- sellers ---------------- */

interface SellerRow { id: number; business_name: string; display_name: string; short_code: string; gstin: string; city: string; state: string; kyc_status: string; created_at: string; rating_avg: number; rating_count: number; email: string; active_listings: number }

/** The registered business name is only worth showing when it differs from the shop name. */
const sameName = (s: { business_name: string; display_name: string }) => s.business_name.trim().toLowerCase() === s.display_name.trim().toLowerCase();

export function SellersPage() {
  const [text, setText, params, update] = useSearchText();
  const status = params.get("status") ?? "";
  const page = Number(params.get("page") ?? 1) || 1;
  const q = useQuery<Paged<SellerRow> & { counts: Record<string, number> }>("/api/admin/sellers", { status, q: params.get("q") ?? "", page }, { keepPrevious: true });
  const d = q.data;
  const c = d?.counts ?? {};
  // GSTIN matters while verifying; once a seller is reviewed it is on their detail page.
  const showGstin = status === "pending";
  return (
    <>
      <PageHeader title="Sellers" subtitle="Verify GSTIN, PAN and bank details before a seller can publish listings." />
      <Card>
        <Tabs label="Seller status" value={status} onChange={(s) => update({ status: s || null, page: null })}
          items={[{ value: "", label: "All" }, { value: "pending", label: "To verify", count: c.pending ?? 0 }, { value: "approved", label: "Approved", count: c.approved ?? 0 }, { value: "rejected", label: "Rejected", count: c.rejected ?? 0 }, { value: "suspended", label: "Suspended", count: c.suspended ?? 0 }]} />
        <SearchBar value={text} onChange={setText} placeholder="Search name, code, GSTIN or email" />
        {q.error && <ErrorState message={q.error.message} onRetry={q.reload} />}
        {!d && <SkeletonTable rows={6} cols={showGstin ? 7 : 6} />}
        {d && d.items.length === 0 && <NoData />}
        {d && d.items.length > 0 && (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Seller</th>{showGstin && <th>GSTIN</th>}<th>City</th><th className="right">Live listings</th><th>Rating</th><th>Status</th><th>Applied</th></tr></thead>
            <tbody>{d.items.map((s) => (
              <tr key={s.id}>
                <td><Link to={`/admin/sellers/${s.id}`} className="table-title">{s.display_name}</Link> <Badge plain>{s.short_code}</Badge>{!sameName(s) && <span className="cell-sub">{s.business_name}</span>}<span className="cell-sub">{s.email}</span></td>
                {showGstin && <td className="pn">{s.gstin}</td>}<td>{s.city}</td>
                <td className="right">{s.active_listings}</td><td>{s.rating_count ? `${s.rating_avg.toFixed(1)}★ (${s.rating_count})` : "—"}</td>
                <td><StatusBadge status={s.kyc_status} /></td><td className="nowrap">{date(s.created_at)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {d && <Pagination page={d.page} pages={d.pages} total={d.total} perPage={d.per_page} onPage={(p) => update({ page: p > 1 ? p : null })} />}
      </Card>
    </>
  );
}

interface SellerStats {
  listings: number; active_listings: number; orders: number; delivered_paise: number; total_paise: number; cancelled: number;
  returned?: number; shipping_paise?: number; commission_delivered_paise?: number; commission_paise?: number; tcs_paise?: number; refund_paise?: number;
}
interface SellerPayouts {
  paid_paise: number; payout_count: number; last_paid_at: string | null; due_paise: number; due_count: number; on_hold_paise: number; on_hold_count: number;
  holding_paise: number; holding_count: number; return_window_days: number;
}
interface SellerDetail extends SellerRow {
  pan: string; phone: string; address_line: string; pincode: string; bank_account_name: string; bank_account_last4: string; bank_ifsc: string;
  kyc_note: string | null; reviewed_at: string | null; full_name: string; user_status: string; short_code: string;
  stats: SellerStats;
  by_status?: { status: string; orders: number; items_paise: number }[];
  payouts?: SellerPayouts;
  history: { action: string; detail: string | null; created_at: string; actor?: string | null }[];
}

const DECISION_LABEL: Record<string, string> = {
  "seller.applied": "Applied", "seller.approve": "Approved", "seller.reject": "Rejected", "seller.suspend": "Suspended", "seller.reinstate": "Reinstated",
  "listing.imported": "Listings imported", "seller.short_code": "Short code changed",
};

/** The note (or other details) of a decision-history entry, as plain text. */
function historyNote(detail: string | null): string {
  if (!detail) return "";
  try {
    const parsed = JSON.parse(detail) as Record<string, unknown>;
    if (typeof parsed.note === "string") return parsed.note;
    return detailText(parsed);
  } catch { return ""; }
}

export function SellerReviewPage({ id }: { id: number }) {
  const q = useQuery<SellerDetail>(`/api/admin/sellers/${id}`);
  const toast = useToast();
  const [decision, setDecision] = useState<"" | "approve" | "reject" | "suspend" | "reinstate">("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | undefined>();
  const s = q.data;
  const saveCode = async () => {
    const value = (code ?? "").trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(value)) { setCodeError("Use exactly 4 letters or digits."); return; }
    setBusy(true);
    setCodeError(undefined);
    try {
      q.mutate(await api.put<SellerDetail>(`/api/admin/sellers/${id}/short-code`, { short_code: value }));
      invalidate("/api/admin/");
      toast(`Short code set to ${value}.`);
      setCode(null);
    } catch (err) { setCodeError(err instanceof ApiError ? err.fields.short_code ?? err.message : errorMessage(err)); } finally { setBusy(false); }
  };
  const decide = async () => {
    setBusy(true);
    setError(undefined);
    try {
      q.mutate(await api.post<SellerDetail>(`/api/admin/sellers/${id}/review`, { decision, note }));
      invalidate("/api/admin/");
      toast(`Seller ${decision === "approve" || decision === "reinstate" ? "approved" : decision === "reject" ? "rejected" : "suspended"}.`);
      setDecision("");
      setNote("");
    } catch (err) { setError(err instanceof ApiError ? err.fields.note ?? err.message : errorMessage(err)); } finally { setBusy(false); }
  };
  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  if (!s) return <SkeletonDetail />;
  const st = s.stats;
  const po = s.payouts;
  const rows = s.by_status ?? [];
  return (
    <>
      <PageHeader title={s.display_name} subtitle={sameName(s) ? undefined : s.business_name} back={{ to: "/admin/sellers", label: "Sellers" }}
        actions={<>
          <Button to={`/admin/listings?status=all&q=${encodeURIComponent(s.display_name)}`}>View listings</Button>
          <Button to={`/admin/orders?seller=${s.id}`}>View orders</Button>
          {s.kyc_status === "pending" && <><Button variant="primary" onClick={() => setDecision("approve")}>Approve</Button><Button variant="danger" onClick={() => setDecision("reject")}>Reject</Button></>}
          {s.kyc_status === "rejected" && <Button variant="primary" onClick={() => setDecision("approve")}>Approve</Button>}
          {s.kyc_status === "approved" && <Button variant="danger" onClick={() => setDecision("suspend")}>Suspend</Button>}
          {s.kyc_status === "suspended" && <Button variant="primary" onClick={() => setDecision("reinstate")}>Reinstate</Button>}
        </>} />
      <div className="kpis mb-4" style={{ "--n": 4 }}>
        <div className="kpi"><span className="micro">Orders</span><span className="kpi__value">{st.orders}</span><span className="kpi__note">{st.cancelled} cancelled{st.returned ? ` · ${st.returned} returned` : ""}</span></div>
        <div className="kpi"><span className="micro">Total sales</span><span className="kpi__value">{rupees(st.total_paise)}</span><span className="kpi__note">{rupees(st.delivered_paise)} delivered</span></div>
        <div className="kpi"><span className="micro">Commission earned</span><span className="kpi__value">{rupees(st.commission_delivered_paise ?? 0)}</span><span className="kpi__note">{rupees(st.commission_paise ?? 0)} incl. orders not yet delivered</span></div>
        <div className="kpi"><span className="micro">Paid out</span><span className="kpi__value">{rupees(po?.paid_paise ?? 0)}</span><span className="kpi__note">{po?.payout_count ?? 0} payouts{po?.last_paid_at ? ` · last ${date(po.last_paid_at)}` : ""}</span></div>
      </div>
      <div className="grid-2">
        <div className="stack-lg">
          <Card title="Verification details" actions={<StatusBadge status={s.kyc_status} />} pad>
            <dl className="dl">
              <dt>Short code</dt><dd><span className="pn strong">{s.short_code}</span>, {s.city} <Button size="sm" variant="ghost" onClick={() => { setCode(s.short_code); setCodeError(undefined); }}>Edit</Button><span className="cell-sub">Shoppers and mechanics see this instead of the shop name.</span></dd>
              <dt>GSTIN</dt><dd className="pn">{s.gstin}</dd>
              <dt>PAN</dt><dd className="pn">{s.pan} {s.gstin.slice(2, 12) === s.pan ? <Badge kind="ok">Matches GSTIN</Badge> : <Badge kind="bad">Mismatch</Badge>}</dd>
              <dt>Contact</dt><dd>{s.full_name} · {s.email} · {s.phone}</dd>
              <dt>Pickup address</dt><dd>{s.address_line}, {s.city}, {s.state} {s.pincode}</dd>
              <dt>Bank</dt><dd>{s.bank_account_name} · ••••{s.bank_account_last4} · <span className="pn">{s.bank_ifsc}</span></dd>
              <dt>Listings</dt><dd>{st.active_listings} live of {st.listings}</dd>
              {s.rating_count > 0 && <><dt>Rating</dt><dd>{s.rating_avg.toFixed(1)} out of 5 ({s.rating_count} {s.rating_count === 1 ? "rating" : "ratings"})</dd></>}
              <dt>Applied</dt><dd>{dateTime(s.created_at)}</dd>
              {s.reviewed_at && <><dt>Last reviewed</dt><dd>{dateTime(s.reviewed_at)}</dd></>}
              {s.kyc_note && <><dt>Note to seller</dt><dd>{s.kyc_note}</dd></>}
            </dl>
          </Card>
          <Card title="Orders by status">
            {rows.length === 0 ? <p className="card__body muted">No orders yet.</p> : (
              <div className="table-wrap"><table className="table table--tight table--keep">
                <thead><tr><th>Status</th><th className="right">Orders</th><th className="right">Parts value</th></tr></thead>
                <tbody>{rows.map((r) => <tr key={r.status}><td><StatusBadge status={r.status} /></td><td className="right">{r.orders}</td><td className="right">{rupees(r.items_paise)}</td></tr>)}</tbody>
                <tfoot><tr><td className="strong">All orders</td><td className="right strong">{rows.reduce((n, r) => n + Number(r.orders), 0)}</td><td className="right strong">{rupees(rows.reduce((n, r) => n + Number(r.items_paise), 0))}</td></tr></tfoot>
              </table></div>
            )}
          </Card>
        </div>
        <div className="stack-lg">
          <Card title="Earnings" pad>
            <MoneyRows rows={[
              { label: "Parts sold", value: rupees(st.total_paise) },
              { label: "Delivery charged", value: rupees(st.shipping_paise ?? 0) },
              { label: "Commission", value: `− ${rupees(st.commission_paise ?? 0)}` },
              { label: "TCS", value: `− ${rupees(st.tcs_paise ?? 0)}` },
              { label: "Seller's share", value: rupees(st.total_paise + (st.shipping_paise ?? 0) - (st.commission_paise ?? 0) - (st.tcs_paise ?? 0)), total: true },
              (st.refund_paise ?? 0) > 0 && { label: "Refunded to buyers (cancelled and returned)", value: rupees(st.refund_paise ?? 0), muted: true },
            ]} />
            <p className="xs muted mt-2">Orders still standing: to pack, packed, shipped, delivered and return requested.</p>
          </Card>
          {po && (
            <Card title="Payouts" actions={<Link to="/admin/payouts" className="small">Open payouts</Link>} pad>
              <MoneyRows rows={[
                { label: <>Paid<span className="cell-sub">{po.payout_count} payouts</span></>, value: rupees(po.paid_paise) },
                { label: <>Due now<span className="cell-sub">{po.due_count} invoices past the return window</span></>, value: rupees(po.due_paise) },
                { label: <>On hold<span className="cell-sub">{po.on_hold_count} invoices held by an admin</span></>, value: rupees(po.on_hold_paise) },
                { label: <>In return window<span className="cell-sub">{po.holding_count} invoices, {po.return_window_days} {po.return_window_days === 1 ? "day" : "days"} after delivery</span></>, value: rupees(po.holding_paise) },
              ]} />
            </Card>
          )}
          <AdminDepositCard sellerId={id} />
          <Card title="Decision history">
            {s.history.length === 0 ? <p className="card__body muted">No decisions recorded yet.</p> : (
              <ul className="events events--pad">{s.history.map((h, i) => {
                const note = historyNote(h.detail);
                return <li key={i}><span className="muted">{dateTime(h.created_at)}</span><span><strong>{DECISION_LABEL[h.action] ?? actionLabel(h.action)}</strong>{h.actor ? <span className="muted"> by {h.actor}</span> : null}{note ? ` — ${note}` : ""}</span></li>;
              })}</ul>
            )}
          </Card>
        </div>
      </div>
      <Dialog open={code !== null} onClose={() => setCode(null)} title="Seller short code"
        footer={<><Button variant="ghost" onClick={() => setCode(null)}>Back</Button><Button variant="primary" busy={busy} onClick={() => void saveCode()}>Save</Button></>}>
        <Field label="Short code" hint="4 letters or digits. Shoppers see it with the city, for example LAKS, Chennai." error={codeError}>{(p) => <input className="input pn" {...p} maxLength={4} autoCapitalize="characters" spellCheck={false} value={code ?? ""} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />}</Field>
      </Dialog>
      <Dialog open={decision !== ""} onClose={() => setDecision("")} title={`${decision.charAt(0).toUpperCase()}${decision.slice(1)} this seller?`}
        footer={<><Button variant="ghost" onClick={() => setDecision("")}>Back</Button><Button variant={decision === "reject" || decision === "suspend" ? "danger" : "primary"} busy={busy} onClick={() => void decide()}>Confirm</Button></>}>
        <Field label={decision === "reject" || decision === "suspend" ? "Note to the seller (required)" : "Note (optional)"} error={error}>{(p) => <textarea className="textarea" {...p} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        {decision === "suspend" && <p className="xs muted mt-2">All of this seller's listings disappear from search immediately. Open orders stay visible to buyers.</p>}
      </Dialog>
    </>
  );
}

/* ---------------- users ---------------- */

interface UserRow { id: number; email: string; full_name: string; phone: string | null; role: string; is_mechanic?: boolean; status: string; created_at: string; orders: number; last_seen: string | null }

export function UsersPage() {
  const [text, setText, params, update] = useSearchText();
  const { user: me } = useAuth();
  const toast = useToast();
  const filter = params.get("status") ?? "";
  const page = Number(params.get("page") ?? 1) || 1;
  const q = useQuery<Paged<UserRow>>("/api/admin/users", { status: filter, q: params.get("q") ?? "", page }, { keepPrevious: true });
  const d = q.data;
  const setStatus = async (u: UserRow, status: "active" | "suspended") => {
    try {
      await api.post(`/api/admin/users/${u.id}/status`, { status });
      q.mutate((prev) => ({ ...prev!, items: prev!.items.map((x) => (x.id === u.id ? { ...x, status } : x)) }));
      toast(status === "suspended" ? `${u.email} suspended and signed out.` : `${u.email} reactivated.`);
    } catch (err) { toast(errorMessage(err), "bad"); }
  };
  return (
    <>
      <PageHeader title="Users" />
      <Card>
        <Tabs label="User type" value={filter} onChange={(s) => update({ status: s || null, page: null })}
          items={[{ value: "", label: "All" }, { value: "buyer", label: "Shoppers" }, { value: "mechanic", label: "Mechanics" }, { value: "seller", label: "Sellers" }, { value: "admin", label: "Admins" }, { value: "suspended", label: "Suspended" }]} />
        <SearchBar value={text} onChange={setText} placeholder="Search name or email" />
        {!d && <SkeletonTable rows={6} cols={7} />}
        {d && d.items.length === 0 && <NoData />}
        {d && d.items.length > 0 && (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>User</th><th>Role</th><th className="right">Orders</th><th>Joined</th><th>Last active</th><th>Status</th><th /></tr></thead>
            <tbody>{d.items.map((u) => (
              <tr key={u.id}>
                <td><span className="strong">{u.full_name}</span><span className="cell-sub">{u.email}{u.phone ? ` · ${u.phone}` : ""}</span></td>
                <td><Badge plain kind={u.role === "admin" ? "ink" : u.role === "seller" ? "info" : u.is_mechanic ? "warn" : undefined}>{u.is_mechanic && u.role === "buyer" ? "mechanic" : u.role}</Badge></td>
                <td className="right">{u.role === "buyer" ? u.orders : ""}</td><td className="nowrap">{date(u.created_at)}</td><td className="nowrap">{u.last_seen ? relative(u.last_seen) : "—"}</td>
                <td><StatusBadge status={u.status === "active" ? "active" : "suspended"} label={u.status === "active" ? "Active" : "Suspended"} /></td>
                <td>{u.role !== "admin" && u.id !== me?.id && (u.status === "active"
                  ? <Button size="sm" variant="danger" onClick={() => void setStatus(u, "suspended")}>Suspend</Button>
                  : <Button size="sm" onClick={() => void setStatus(u, "active")}>Reactivate</Button>)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        {d && <Pagination page={d.page} pages={d.pages} total={d.total} perPage={d.per_page} onPage={(p) => update({ page: p > 1 ? p : null })} />}
      </Card>
    </>
  );
}

/* ---------------- audit ---------------- */

interface AuditRow { id: number; action: string; entity: string; entity_id: string | null; detail: Record<string, unknown> | null; ip?: string | null; created_at: string; actor_role: string | null; actor: string | null; actor_name?: string | null; order_id?: number | null }

/** Readable names for audit action codes. Unknown codes fall back to a tidied-up version of the code. */
const ACTION_LABEL: Record<string, string> = {
  "seller.applied": "Seller applied", "seller.approve": "Seller approved", "seller.reject": "Seller rejected", "seller.suspend": "Seller suspended", "seller.reinstate": "Seller reinstated",
  "listing.created": "Listing created", "listing.updated": "Listing edited", "listing.inventory": "Price or stock changed", "listing.photos": "Photos changed",
  "listing.imported": "Listings imported", "listing.submit": "Listing sent for review", "listing.archive": "Listing archived", "listing.restore": "Listing restored",
  "listing.approve": "Listing approved", "listing.reject": "Listing sent back", "listing.takedown": "Listing taken down",
  "order.placed": "Order placed", "payment.succeeded": "Payment received", "payment.failed": "Payment failed",
  "fulfilment.pack": "Shipment packed", "fulfilment.ship": "Shipment dispatched", "fulfilment.deliver": "Shipment delivered", "fulfilment.cancel": "Shipment cancelled by seller",
  "fulfilment.accept_return": "Return accepted", "fulfilment.reject_return": "Return declined", "fulfilment.cancelled_by_buyer": "Shipment cancelled by buyer",
  "fulfilment.return_requested": "Return requested", "fulfilment.admin_deliver": "Marked delivered by admin", "fulfilment.admin_cancel": "Shipment cancelled by admin",
  "fulfilment.admin_accept_return": "Return accepted by admin", "fulfilment.admin_book_return_pickup": "Return pickup booked by admin", "fulfilment.book_return_pickup": "Return pickup booked", "fulfilment.practice_return_update": "Practice return update", "fulfilment.admin_reject_return": "Return declined by admin",
  "payout.created": "Payout recorded", "payout.hold": "Invoice put on hold", "payout.release": "Invoice released for payout",
  "mechanic.applied": "Mechanic applied", "mechanic.approve": "Mechanic approved", "mechanic.reject": "Mechanic rejected", "mechanic.suspend": "Mechanic suspended",
  "mechanic.reinstate": "Mechanic reinstated", "mechanic.tier": "Mechanic tier changed",
  "user.active": "User reactivated", "user.suspended": "User suspended", "user.password_changed": "Password changed", "user.google_linked": "Google sign-in linked",
  "admin.created": "Admin added", "admin.blocked": "Admin blocked", "admin.unblocked": "Admin unblocked", "admin.made_admin": "Made admin", "admin.made_super_admin": "Made super admin",
  "admin.password_reset": "Admin password reset",
  "make.created": "Make added", "make.updated": "Make edited", "model.created": "Model added", "model.updated": "Model edited",
  "variant.created": "Variant added", "variant.updated": "Variant edited", "category.created": "Category added", "category.updated": "Category edited",
  "category.image_set": "Category picture set", "category.image_removed": "Category picture removed", "brand.created": "Brand added", "brand.updated": "Brand edited",
  "settings.updated": "Settings changed", "settings.theme_changed": "Theme changed",
};

export function actionLabel(code: string): string {
  if (ACTION_LABEL[code]) return ACTION_LABEL[code]!;
  const words = code.replace(/[._]/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const ENTITY_LABEL: Record<string, string> = {
  seller: "Seller", product: "Listing", order: "Order", fulfilment: "Shipment", payout: "Payout", mechanic: "Mechanic", user: "User",
  make: "Make", model: "Model", variant: "Variant", category: "Category", brand: "Brand", settings: "Settings",
};
const entityLabel = (e: string) => ENTITY_LABEL[e] ?? e.charAt(0).toUpperCase() + e.slice(1);

/** Readable names for the keys found in audit details. */
const DETAIL_KEY: Record<string, string> = {
  note: "Note", gstin: "GSTIN", status: "Status", price_paise: "Price", stock: "Stock", added: "Photos added", mode: "Mode", total_paise: "Total", method: "Payment",
  provider: "Provider", payment: "Payment ID", order: "Order", seller_id: "Seller", net_paise: "Net", reference: "Reference", invoices: "Invoices",
  left_unpaid: "Left unpaid", batch: "Bulk reference", garage_name: "Garage", city: "City", from: "From", to: "To", tier: "Tier", email: "Email",
  super_admin: "Super admin", name: "Name", code: "Code", commission_bps: "Commission", shipping_fee_paise: "Delivery fee",
  free_shipping_threshold_paise: "Free delivery from", return_window_days: "Return window (days)",
  mechanic_t1_discount_bps: "Tier 1 discount", mechanic_t1_commission_bps: "Tier 1 commission", mechanic_t2_discount_bps: "Tier 2 discount", mechanic_t2_commission_bps: "Tier 2 commission",
};

function detailValue(key: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") {
    if (key.endsWith("_paise")) return rupees(v);
    if (key.endsWith("_bps")) return `${v / 100}%`;
    return String(v);
  }
  if (Array.isArray(v)) {
    // Settings changes are stored as [before, after].
    if (v.length === 2 && (typeof v[0] !== "object" || v[0] === null)) return `${detailValue(key, v[0])} → ${detailValue(key, v[1])}`;
    return `${v.length} items`;
  }
  if (typeof v === "object") return "changed";
  return String(v);
}

/** Audit details as readable "Key: value" text. */
export function detailText(detail: Record<string, unknown> | null): string {
  if (!detail) return "";
  return Object.entries(detail).map(([k, v]) => `${DETAIL_KEY[k] ?? k.replace(/_/g, " ")}: ${detailValue(k, v)}`).join(" · ");
}

/** Link to the record an audit entry is about, where the admin portal has a page for it. */
function entityLink(a: AuditRow): string | null {
  if (!a.entity_id) return null;
  if (a.entity === "seller") return `/admin/sellers/${a.entity_id}`;
  if (a.entity === "product") return `/admin/listings/${a.entity_id}`;
  if (a.entity === "order") return `/admin/orders/${a.entity_id}`;
  if (a.entity === "fulfilment" && a.order_id) return `/admin/orders/${a.order_id}`;
  return null;
}

export function AuditPage() {
  const [text, setText, params, update] = useSearchText();
  const entity = params.get("entity") ?? "";
  const page = Number(params.get("page") ?? 1) || 1;
  const q = useQuery<Paged<AuditRow> & { entities: string[] }>("/api/admin/audit", { entity, q: params.get("q") ?? "", page }, { keepPrevious: true });
  const d = q.data;
  return (
    <>
      <PageHeader title="Audit log" subtitle="Every change to money, stock, listings, sellers and settings — who, what and when." />
      <Card>
        <div className="toolbar">
          <div className="input-group"><LuSearch aria-hidden="true" /><input className="input" type="search" placeholder="Action, email or record ID" aria-label="Search audit log" value={text} onChange={(e) => setText(e.target.value)} /></div>
          <select className="select select--compact" aria-label="Record type" value={entity} onChange={(e) => update({ entity: e.target.value || null, page: null })}>
            <option value="">All records</option>{d?.entities.map((e) => <option key={e} value={e}>{entityLabel(e)}</option>)}
          </select>
        </div>
        {!d && <SkeletonTable rows={8} cols={5} />}
        {d && d.items.length === 0 && <NoData />}
        {d && d.items.length > 0 && (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>Details</th></tr></thead>
            <tbody>{d.items.map((a) => {
              const to = entityLink(a);
              const record = `${entityLabel(a.entity)}${a.entity_id ? ` #${a.entity_id}` : ""}`;
              return (
                <tr key={a.id}>
                  <td className="nowrap">{dateTime(a.created_at)}</td>
                  <td>{a.actor_name ?? a.actor ?? "System"}{a.actor_name && a.actor && <span className="cell-sub">{a.actor}</span>}{a.actor_role && <span className="cell-sub">{a.actor_role}</span>}</td>
                  <td>{actionLabel(a.action)}</td>
                  <td className="nowrap">{to ? <Link to={to}>{record}</Link> : record}</td>
                  <td className="xs cell-narrow">{detailText(a.detail) || "—"}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
        {d && <Pagination page={d.page} pages={d.pages} total={d.total} perPage={d.per_page} onPage={(p) => update({ page: p > 1 ? p : null })} />}
      </Card>
    </>
  );
}
