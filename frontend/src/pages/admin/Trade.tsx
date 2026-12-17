// Admin: mechanics (two tiers) and seller payouts (single settle, bulk payout, invoice by invoice).
import { Fragment, useEffect, useMemo, useState } from "react";
import { LuBan, LuCheck, LuChevronDown, LuChevronRight, LuCirclePause, LuCirclePlay, LuRotateCcw, LuWallet, LuX } from "react-icons/lu";
import { api, errorMessage, ApiError } from "../../lib/api";
import { date, matchesSearch, rupees } from "../../lib/format";
import { useDebounced, useQuery } from "../../lib/query";
import { Link, useSearchParams } from "../../lib/router";
import type { Paged } from "../../lib/types";
import { useToast } from "../../state/app";
import { Alert, Badge, Button, Card, Dialog, ErrorState, Field, FilterBox, NoData, NoMatches, PageHeader, Pagination, SkeletonTable, Tabs } from "../../ui/core";

/* ------------------------------------------------ mechanics ------------------------------------------------ */

type MechanicStatus = "pending" | "approved" | "rejected" | "suspended";
interface MechanicRow {
  id: number; garage_name: string; phone: string; city: string; state: string; pincode: string; status: MechanicStatus; tier: 1 | 2; note: string | null;
  created_at: string; approved_at: string | null; user_id: number; full_name: string; email: string; order_count: number; paid_order_count?: number; spend_paise: number; discount_paise: number;
}
interface TierRule { tier: 1 | 2; discount_bps: number; commission_bps: number }
interface MechanicList extends Paged<MechanicRow> { counts: Partial<Record<MechanicStatus, number>>; tiers: TierRule[]; standard_commission_bps: number }

const pct = (bps: number) => `${bps / 100}%`;
const STATUS_BADGE: Record<MechanicStatus, { kind?: "ok" | "warn" | "bad" | "info"; label: string }> = {
  pending: { kind: "warn", label: "To approve" }, approved: { kind: "ok", label: "Approved" }, rejected: { kind: "bad", label: "Rejected" }, suspended: { kind: "bad", label: "Suspended" },
};

export function MechanicsAdminPage() {
  const [params, setParams] = useSearchParams();
  const status = (params.get("status") ?? "") as MechanicStatus | "";
  const page = Number(params.get("page") ?? 1);
  const [find, setFind] = useState("");
  const search = useDebounced(find.trim(), 250);
  const q = useQuery<MechanicList>("/api/admin/mechanics", { status, q: search, page }, { keepPrevious: true });
  const toast = useToast();
  const [busy, setBusy] = useState<string>("");
  const [ask, setAsk] = useState<{ row: MechanicRow; action: "reject" | "suspend" } | null>(null);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState("");
  const go = (next: Record<string, string>) => setParams(next);

  const decide = async (row: MechanicRow, action: "approve" | "reject" | "suspend" | "reinstate" | "tier", tier?: 1 | 2, why?: string) => {
    setBusy(`${row.id}:${action}:${tier ?? ""}`);
    try {
      await api.post(`/api/admin/mechanics/${row.id}/decision`, { action, ...(tier ? { tier } : {}), ...(why ? { note: why } : {}) });
      toast(action === "approve" ? `${row.garage_name} approved as Tier ${tier ?? row.tier}.` : action === "tier" ? `${row.garage_name} moved to Tier ${tier}.` : action === "reinstate" ? `${row.garage_name} is active again.` : action === "reject" ? "Application rejected." : "Mechanic suspended.");
      setAsk(null);
      setNote("");
      q.reload();
    } catch (err) {
      if (err instanceof ApiError && err.fields?.note) setNoteError(err.fields.note);
      else toast(errorMessage(err), "bad");
    } finally { setBusy(""); }
  };
  const d = q.data;
  const counts = d?.counts ?? {};
  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  return (
    <>
      <PageHeader title="Mechanics" subtitle="Garages that buy at a trade price. Approve each one into Tier 1 or Tier 2; the tier sets the discount they get and the commission you charge the seller." />
      <div className="stack-lg">
        {d && (
          <div className="tier-cards">
            {d.tiers.map((t) => (
              <div key={t.tier} className="tier-card">
                <div className="tier-card__name">Tier {t.tier}</div>
                <div className="tier-card__row"><span>Mechanic's discount</span><strong>{pct(t.discount_bps)}</strong></div>
                <div className="tier-card__row"><span>Commission from seller</span><strong>{pct(t.commission_bps)}</strong></div>
              </div>
            ))}
            <div className="tier-card tier-card--note">
              <div className="tier-card__name">Regular shoppers</div>
              <div className="tier-card__row"><span>Discount</span><strong>—</strong></div>
              <div className="tier-card__row"><span>Commission from seller</span><strong>{pct(d.standard_commission_bps)}</strong></div>
              <Link to="/admin/settings" className="small">Change the percentages in Settings</Link>
            </div>
          </div>
        )}
        <Card>
          <Tabs
            label="Mechanic status"
            value={status}
            onChange={(v) => go({ status: v, page: "" })}
            items={[
              { value: "", label: "All" },
              { value: "pending", label: "To approve", count: counts.pending ?? 0 },
              { value: "approved", label: "Approved", count: counts.approved ?? 0 },
              { value: "suspended", label: "Suspended", count: counts.suspended ?? 0 },
              { value: "rejected", label: "Rejected", count: counts.rejected ?? 0 },
            ]}
          />
          <div className="card__body"><FilterBox value={find} onChange={(v) => { setFind(v); if (page !== 1) go({ page: "" }); }} placeholder="Search garage, name, phone, email or city" /></div>
          {!d && <SkeletonTable rows={4} cols={7} />}
          {d && d.items.length === 0 && <NoData />}
          {d && d.items.length > 0 && (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Garage</th><th>Contact</th><th className="right">Orders</th><th>Status</th><th>Tier</th><th /></tr></thead>
              <tbody>{d.items.map((m) => (
                <tr key={m.id}>
                  <td className="mech-garage"><span className="table-title">{m.garage_name}</span><span className="cell-sub">{m.city}, {m.state}</span><span className="cell-sub">{m.status === "approved" && m.approved_at ? `Approved ${date(m.approved_at)}` : `Applied ${date(m.created_at)}`}</span></td>
                  <td>{m.full_name}<span className="cell-sub">{m.phone}</span><span className="cell-sub">{m.email}</span></td>
                  <td className="right">{m.paid_order_count ?? m.order_count}<span className="cell-sub">{rupees(m.spend_paise)} spent</span>{m.discount_paise > 0 && <span className="cell-sub">{rupees(m.discount_paise)} discount given</span>}</td>
                  <td><Badge kind={STATUS_BADGE[m.status].kind}>{STATUS_BADGE[m.status].label}</Badge>{m.note && <span className="cell-sub">{m.note}</span>}</td>
                  <td>
                    {m.status === "approved" ? (
                      <select className="select select--sm" aria-label={`Tier for ${m.garage_name}`} value={m.tier} disabled={busy !== ""} onChange={(e) => void decide(m, "tier", Number(e.target.value) as 1 | 2)}>
                        <option value={1}>Tier 1</option><option value={2}>Tier 2</option>
                      </select>
                    ) : <span className="muted">—</span>}
                  </td>
                  <td>
                    <div className="row row--end" style={{ "--gap": "6px" }}>
                      {(m.status === "pending" || m.status === "rejected") && (
                        <>
                          <Button size="sm" variant="primary" icon={LuCheck} busy={busy === `${m.id}:approve:1`} onClick={() => void decide(m, "approve", 1)}>Approve as Tier 1</Button>
                          <Button size="sm" variant="primary" icon={LuCheck} busy={busy === `${m.id}:approve:2`} onClick={() => void decide(m, "approve", 2)}>Approve as Tier 2</Button>
                        </>
                      )}
                      {m.status === "pending" && <Button size="sm" variant="ghost" icon={LuX} onClick={() => { setAsk({ row: m, action: "reject" }); setNote(""); setNoteError(""); }}>Reject</Button>}
                      {m.status === "approved" && <Button size="sm" variant="ghost" icon={LuBan} onClick={() => { setAsk({ row: m, action: "suspend" }); setNote(""); setNoteError(""); }}>Suspend</Button>}
                      {m.status === "suspended" && <Button size="sm" icon={LuRotateCcw} busy={busy === `${m.id}:reinstate:`} onClick={() => void decide(m, "reinstate")}>Reinstate</Button>}
                    </div>
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          {d && d.pages > 1 && <Pagination page={d.page} pages={d.pages} total={d.total} perPage={d.per_page} onPage={(p) => go({ page: String(p) })} />}
        </Card>
      </div>
      <Dialog
        open={ask !== null}
        onClose={() => setAsk(null)}
        title={ask?.action === "reject" ? "Reject this application?" : "Suspend this mechanic?"}
        footer={<><Button variant="ghost" onClick={() => setAsk(null)}>Cancel</Button><Button variant="danger" busy={busy !== ""} onClick={() => ask && void decide(ask.row, ask.action, undefined, note)}>{ask?.action === "reject" ? "Reject" : "Suspend"}</Button></>}
      >
        {ask && (
          <div className="stack">
            <p>{ask.action === "reject" ? `${ask.row.garage_name} will keep ordering at regular prices.` : `${ask.row.garage_name} loses the trade price until you reinstate the account.`}</p>
            <Field label="Reason the mechanic will see" error={noteError}>{(p) => <textarea className="textarea" {...p} rows={3} maxLength={300} value={note} onChange={(e) => { setNote(e.target.value); setNoteError(""); }} />}</Field>
          </div>
        )}
      </Dialog>
    </>
  );
}

/* ------------------------------------------------ payouts ------------------------------------------------ */

interface PayLine { id: number; order_number: string; invoice_number: string | null; delivered_at: string; gross_paise: number; commission_paise: number; tcs_paise: number; net_paise: number; mechanic_tier: 1 | 2 | null; hold_note: string | null }
interface PaySeller { id: number; display_name: string; bank_account_last4: string; bank_ifsc: string; eligible_paise: number; eligible_count: number; holding_paise: number; on_hold_paise: number; on_hold_count: number; lines: PayLine[]; held_lines: PayLine[]; deposit_balance_paise?: number }
interface AdminPayouts {
  sellers: PaySeller[];
  history: { id: number; reference: string; batch_reference: string | null; seller: string; gross_paise: number; commission_paise: number; tcs_paise: number; net_paise: number; fulfilment_count: number; created_at: string; created_by_name?: string | null }[];
  deposit_rules?: { target_paise: number; rate_bps: number };
  totals?: { due_paise: number; due_count: number; on_hold_paise: number; on_hold_count: number; holding_paise: number; paid_this_month_paise: number; paid_this_month_count: number };
}

/**
 * Two ways to pay, chosen with the "Bulk payout" switch:
 *  - off: single settle — one seller at a time with its own Settle button;
 *  - on:  tick several sellers and pay them together under one batch reference.
 * In both, opening a seller lists its invoices; untick the ones to leave out (or put one on hold with
 * a note), and only the ticked invoices are paid.
 */
export function PayoutsAdminPage() {
  const q = useQuery<AdminPayouts>("/api/admin/payouts");
  const toast = useToast();
  const [find, setFind] = useState("");
  const [bulk, setBulk] = useState(false);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [sellersOn, setSellersOn] = useState<Set<number>>(new Set());   // bulk: sellers ticked
  const [left, setLeft] = useState<Set<number>>(new Set());             // invoices unticked (by fulfilment id)
  const [busy, setBusy] = useState<string>("");
  const [confirm, setConfirm] = useState<{ sellers: PaySeller[] } | null>(null);
  const [hold, setHold] = useState<{ seller: PaySeller; line: PayLine } | null>(null);
  const [holdNote, setHoldNote] = useState("");
  const d = q.data;
  const t = d?.totals;

  // Forget ticks for invoices that are gone after a reload (paid, or held by another admin).
  useEffect(() => {
    if (!d) return;
    const ids = new Set(d.sellers.flatMap((s) => s.lines.map((l) => l.id)));
    setLeft((prev) => { const next = new Set([...prev].filter((id) => ids.has(id))); return next.size === prev.size ? prev : next; });
    setSellersOn((prev) => { const next = new Set([...prev].filter((id) => d.sellers.some((s) => s.id === id && s.lines.length > 0))); return next.size === prev.size ? prev : next; });
  }, [d]);

  const chosen = (s: PaySeller) => s.lines.filter((l) => !left.has(l.id));
  const earned = (lines: PayLine[]) => lines.reduce((sum, l) => sum + l.net_paise, 0);
  // Security deposit kept from this payout: what the seller owes first, then the deposit share up to the
  // target (same rule as the server, services/deposit.ts depositCut).
  const kept = (s: PaySeller, lines: PayLine[]) => {
    const pay = Math.max(0, earned(lines));
    const balance = s.deposit_balance_paise ?? 0;
    const rules = d?.deposit_rules ?? { target_paise: 0, rate_bps: 0 };
    const recover = Math.min(pay, Math.max(0, -balance));
    const room = Math.max(0, rules.target_paise - (balance + recover));
    return recover + Math.min(room, Math.round(((pay - recover) * rules.rate_bps) / 10_000));
  };
  const net = (lines: PayLine[], s?: PaySeller) => earned(lines) - (s ? kept(s, lines) : 0);
  const sellers = d?.sellers.filter((s) => matchesSearch(find, s.display_name, s.bank_ifsc, s.bank_account_last4, ...s.lines.map((l) => `${l.order_number} ${l.invoice_number ?? ""}`)));
  const history = d?.history.filter((p) => matchesSearch(find, p.reference, p.seller, p.batch_reference ?? ""));
  const payable = useMemo(() => (d?.sellers ?? []).filter((s) => s.lines.length > 0), [d]);
  const picked = payable.filter((s) => sellersOn.has(s.id) && chosen(s).length > 0);
  const allOn = payable.length > 0 && payable.every((s) => sellersOn.has(s.id));
  const toggle = (set: Set<number>, id: number, on?: boolean) => { const next = new Set(set); if (on ?? !next.has(id)) next.add(id); else next.delete(id); return next; };

  const pay = async (list: PaySeller[]) => {
    setBusy("pay");
    try {
      const body = (s: PaySeller) => ({ seller_id: s.id, ...(chosen(s).length === s.lines.length ? {} : { fulfilment_ids: chosen(s).map((l) => l.id) }) });
      if (list.length === 1) {
        const r = await api.post<{ reference: string; net_paise: number; fulfilment_count: number }>("/api/admin/payouts", body(list[0]!));
        toast(`Payout ${r.reference} created: ${rupees(r.net_paise)} for ${r.fulfilment_count} ${r.fulfilment_count === 1 ? "invoice" : "invoices"}.`);
      } else {
        const r = await api.post<{ batch_reference: string | null; total_net_paise: number; payouts: unknown[] }>("/api/admin/payouts/bulk", { payouts: list.map(body) });
        toast(`Bulk payout ${r.batch_reference ?? ""} created: ${rupees(r.total_net_paise)} to ${r.payouts.length} sellers.`);
      }
      setConfirm(null);
      setSellersOn(new Set());
      q.reload();
    } catch (err) { toast(errorMessage(err), "bad"); q.reload(); } finally { setBusy(""); }
  };
  const setHoldState = async (line: PayLine, on: boolean, note?: string) => {
    setBusy(`hold:${line.id}`);
    try {
      await api.post(`/api/admin/fulfilments/${line.id}/payout-hold`, { hold: on, ...(note ? { note } : {}) });
      toast(on ? "Invoice put on hold. It stays out of payouts until you release it." : "Invoice released. It can be paid again.");
      setHold(null);
      setHoldNote("");
      q.reload();
    } catch (err) { toast(errorMessage(err), "bad"); } finally { setBusy(""); }
  };

  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  return (
    <>
      <PageHeader title="Payouts" subtitle="Settle delivered orders that are past the return window. Each settlement records commission and TCS for GSTR-8." />
      <div className="stack-lg">
        {t && (
          <div className="kpis" style={{ "--n": 4 }}>
            <div className="kpi"><span className="micro">Due now</span><span className="kpi__value">{rupees(t.due_paise)}</span><span className="kpi__note">{t.due_count} {t.due_count === 1 ? "invoice" : "invoices"} past the return window</span></div>
            <div className="kpi"><span className="micro">On hold</span><span className="kpi__value">{rupees(t.on_hold_paise)}</span><span className="kpi__note">{t.on_hold_count} {t.on_hold_count === 1 ? "invoice" : "invoices"} held back</span></div>
            <div className="kpi"><span className="micro">In return window</span><span className="kpi__value">{rupees(t.holding_paise)}</span><span className="kpi__note">Payable once the window ends</span></div>
            <div className="kpi"><span className="micro">Paid this month</span><span className="kpi__value">{rupees(t.paid_this_month_paise)}</span><span className="kpi__note">{t.paid_this_month_count} {t.paid_this_month_count === 1 ? "payout" : "payouts"}</span></div>
          </div>
        )}
        <FilterBox value={find} onChange={setFind} placeholder="Search seller, IFSC, order, invoice or payout reference" />
        <Card
          title="Due to sellers"
          actions={
            <label className="check payout-mode">
              <input type="checkbox" checked={bulk} onChange={(e) => { setBulk(e.target.checked); if (!e.target.checked) setSellersOn(new Set()); }} />
              <span><strong>Bulk payout</strong><span className="small muted"> — pay several sellers together</span></span>
            </label>
          }
        >
          {!d && <SkeletonTable rows={3} cols={5} />}
          {d && d.sellers.length === 0 && <p className="card__body muted">Nothing is due right now.</p>}
          {d && d.sellers.length > 0 && sellers?.length === 0 && <NoMatches query={find} />}
          {sellers && sellers.length > 0 && (
            <>
              <p className="card__body small muted payout-help">
                {bulk ? "Tick the sellers to pay, then use the button below. " : "Each seller is settled on its own. "}
                Click a seller to see its invoices and untick any that should not be paid yet.
              </p>
              <div className="table-wrap"><table className="table payout-table">
                <thead><tr>
                  {bulk && <th className="payout-table__tick"><input type="checkbox" aria-label="Select every seller" checked={allOn} onChange={(e) => setSellersOn(e.target.checked ? new Set(payable.map((s) => s.id)) : new Set())} /></th>}
                  <th>Seller</th><th className="right">Invoices</th><th className="right">To pay now</th><th className="right">On hold</th><th className="right">In return window</th><th />
                </tr></thead>
                <tbody>{sellers.map((s) => {
                  const mine = chosen(s);
                  const isOpen = open.has(s.id);
                  return (
                    <Fragment key={s.id}>
                      <tr className={isOpen ? "is-open" : ""}>
                        {bulk && <td className="payout-table__tick"><input type="checkbox" aria-label={`Pay ${s.display_name}`} disabled={mine.length === 0} checked={sellersOn.has(s.id) && mine.length > 0} onChange={(e) => setSellersOn(toggle(sellersOn, s.id, e.target.checked))} /></td>}
                        <td>
                          <button type="button" className="payout-seller" aria-expanded={isOpen} onClick={() => setOpen(toggle(open, s.id))}>
                            {isOpen ? <LuChevronDown aria-hidden="true" /> : <LuChevronRight aria-hidden="true" />}<span className="table-title">{s.display_name}</span>
                          </button>
                        </td>
                        <td className="right">{mine.length}{mine.length !== s.lines.length && <span className="cell-sub">of {s.lines.length}</span>}</td>
                        <td className="right strong">{rupees(net(mine, s))}{kept(s, mine) > 0 && <span className="cell-sub">{rupees(kept(s, mine))} kept for deposit</span>}</td>
                        <td className="right">{s.on_hold_count > 0 ? <>{rupees(s.on_hold_paise)}<span className="cell-sub">{s.on_hold_count} {s.on_hold_count === 1 ? "invoice" : "invoices"}</span></> : <span className="muted">—</span>}</td>
                        <td className="right muted">{rupees(s.holding_paise)}</td>
                        <td className="right">{!bulk && mine.length > 0 && <Button size="sm" variant="primary" icon={LuWallet} onClick={() => setConfirm({ sellers: [s] })}>Settle</Button>}</td>
                      </tr>
                      {isOpen && (
                        <tr className="payout-detail"><td colSpan={bulk ? 7 : 6}>
                          {s.lines.length === 0 && s.held_lines.length === 0 && <p className="small muted">Nothing is past the return window yet.</p>}
                          {(s.lines.length > 0 || s.held_lines.length > 0) && (
                            <table className="table table--inner">
                              <thead><tr><th className="payout-table__tick"><input type="checkbox" aria-label={`Select every invoice of ${s.display_name}`} checked={s.lines.length > 0 && mine.length === s.lines.length} disabled={s.lines.length === 0} onChange={(e) => setLeft((prev) => { const next = new Set(prev); for (const l of s.lines) { if (e.target.checked) next.delete(l.id); else next.add(l.id); } return next; })} /></th><th>Invoice</th><th>Order</th><th>Delivered</th><th className="right">Gross</th><th className="right">Commission</th><th className="right">TCS</th><th className="right">Net</th><th /></tr></thead>
                              <tbody>
                                {s.lines.map((l) => (
                                  <tr key={l.id} className={left.has(l.id) ? "is-off" : ""}>
                                    <td className="payout-table__tick"><input type="checkbox" aria-label={`Pay invoice ${l.invoice_number ?? l.order_number}`} checked={!left.has(l.id)} onChange={(e) => setLeft(toggle(left, l.id, !e.target.checked))} /></td>
                                    <td><span className="pn">{l.invoice_number ?? "—"}</span></td>
                                    <td><span className="pn">{l.order_number}</span>{l.mechanic_tier && <span className="cell-sub">Mechanic Tier {l.mechanic_tier}</span>}</td>
                                    <td>{date(l.delivered_at)}</td>
                                    <td className="right">{rupees(l.gross_paise)}</td><td className="right">{rupees(l.commission_paise)}</td><td className="right">{rupees(l.tcs_paise)}</td>
                                    <td className="right strong">{rupees(l.net_paise)}</td>
                                    <td className="right"><Button size="sm" variant="ghost" icon={LuCirclePause} onClick={() => { setHold({ seller: s, line: l }); setHoldNote(""); }}>Hold</Button></td>
                                  </tr>
                                ))}
                                {s.held_lines.map((l) => (
                                  <tr key={l.id} className="is-held">
                                    <td className="payout-table__tick"><input type="checkbox" disabled aria-label="On hold" /></td>
                                    <td><span className="pn">{l.invoice_number ?? "—"}</span></td>
                                    <td><span className="pn">{l.order_number}</span></td>
                                    <td>{date(l.delivered_at)}</td>
                                    <td className="right">{rupees(l.gross_paise)}</td><td className="right">{rupees(l.commission_paise)}</td><td className="right">{rupees(l.tcs_paise)}</td>
                                    <td className="right">{rupees(l.net_paise)}<span className="cell-sub"><Badge kind="warn">On hold</Badge> {l.hold_note}</span></td>
                                    <td className="right"><Button size="sm" variant="ghost" icon={LuCirclePlay} busy={busy === `hold:${l.id}`} onClick={() => void setHoldState(l, false)}>Release</Button></td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </td></tr>
                      )}
                    </Fragment>
                  );
                })}</tbody>
              </table></div>
              {bulk && (
                <div className="payout-bar">
                  <span>{picked.length === 0 ? "No seller selected." : <><strong>{picked.length}</strong> {picked.length === 1 ? "seller" : "sellers"} · <strong>{picked.reduce((n, s) => n + chosen(s).length, 0)}</strong> invoices · <strong>{rupees(picked.reduce((n, s) => n + net(chosen(s), s), 0))}</strong></>}</span>
                  <Button variant="primary" icon={LuWallet} disabled={picked.length === 0} onClick={() => setConfirm({ sellers: picked })}>Pay selected</Button>
                </div>
              )}
            </>
          )}
        </Card>
        <Card title="Settlement history">
          {!d && <SkeletonTable rows={3} cols={9} />}
          {d && d.history.length === 0 && <p className="card__body muted">No settlements yet.</p>}
          {d && d.history.length > 0 && history?.length === 0 && <NoMatches query={find} />}
          {history && history.length > 0 && (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Reference</th><th>Seller</th><th>Date</th><th>Paid by</th><th className="right">Invoices</th><th className="right">Gross</th><th className="right">Commission</th><th className="right">TCS</th><th className="right">Net paid</th></tr></thead>
              <tbody>{history.map((p) => <tr key={p.id}><td><span className="pn strong">{p.reference}</span>{p.batch_reference && <span className="cell-sub">Bulk {p.batch_reference}</span>}</td><td>{p.seller}</td><td>{date(p.created_at)}</td><td>{p.created_by_name ?? "—"}</td><td className="right">{p.fulfilment_count}</td><td className="right">{rupees(p.gross_paise)}</td><td className="right">{rupees(p.commission_paise)}</td><td className="right">{rupees(p.tcs_paise)}</td><td className="right strong">{rupees(p.net_paise)}</td></tr>)}</tbody>
            </table></div>
          )}
        </Card>
      </div>

      <Dialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm && confirm.sellers.length > 1 ? "Create bulk payout?" : "Create payout?"}
        wide
        footer={<><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button><Button variant="primary" icon={LuWallet} busy={busy === "pay"} onClick={() => confirm && void pay(confirm.sellers)}>Confirm payout</Button></>}
      >
        {confirm && (
          <div className="stack">
            <table className="table table--inner">
              <thead><tr><th>Seller</th><th className="right">Invoices paid</th><th className="right">Left unpaid</th><th className="right">Earned</th><th className="right">Kept for deposit</th><th className="right">Send to bank</th></tr></thead>
              <tbody>{confirm.sellers.map((s) => <tr key={s.id}><td>{s.display_name}<span className="cell-sub pn">••••{s.bank_account_last4} · {s.bank_ifsc}</span></td><td className="right">{chosen(s).length}</td><td className="right">{s.lines.length - chosen(s).length + s.held_lines.length}</td><td className="right">{rupees(earned(chosen(s)))}</td><td className="right">{kept(s, chosen(s)) ? `− ${rupees(kept(s, chosen(s)))}` : "—"}</td><td className="right strong">{rupees(net(chosen(s), s))}</td></tr>)}</tbody>
              <tfoot><tr><td className="strong">Total</td><td className="right strong">{confirm.sellers.reduce((n, s) => n + chosen(s).length, 0)}</td><td /><td className="right">{rupees(confirm.sellers.reduce((n, s) => n + earned(chosen(s)), 0))}</td><td className="right">{rupees(confirm.sellers.reduce((n, s) => n + kept(s, chosen(s)), 0))}</td><td className="right strong">{rupees(confirm.sellers.reduce((n, s) => n + net(chosen(s), s), 0))}</td></tr></tfoot>
            </table>
            <Alert kind="info">This records the settlement. Send the money from your bank using the payout reference; invoices left unpaid stay due and can be paid later.</Alert>
          </div>
        )}
      </Dialog>

      <Dialog
        open={hold !== null}
        onClose={() => setHold(null)}
        title="Put this invoice on hold?"
        footer={<><Button variant="ghost" onClick={() => setHold(null)}>Cancel</Button><Button variant="primary" icon={LuCirclePause} busy={busy.startsWith("hold:")} onClick={() => hold && void setHoldState(hold.line, true, holdNote)}>Put on hold</Button></>}
      >
        {hold && (
          <div className="stack">
            <p>Invoice <span className="pn">{hold.line.invoice_number ?? hold.line.order_number}</span> of {hold.seller.display_name} ({rupees(hold.line.net_paise)}) stays out of every payout until you release it. The seller sees it as on hold.</p>
            <Field label="What is the problem?" optional>{(p) => <textarea className="textarea" {...p} rows={3} maxLength={300} value={holdNote} onChange={(e) => setHoldNote(e.target.value)} />}</Field>
          </div>
        )}
      </Dialog>
    </>
  );
}
