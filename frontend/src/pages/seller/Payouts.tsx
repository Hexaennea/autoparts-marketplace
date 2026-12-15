import { Fragment, useState } from "react";
import { type Deposit, SellerDepositCard } from "../Deposit";
import { date, matchesSearch, rupees } from "../../lib/format";
import { useQuery } from "../../lib/query";
import { Link } from "../../lib/router";
import { Button, Card, ErrorState, FilterBox, NoMatches, PageHeader, SkeletonKpis, SkeletonTable } from "../../ui/core";

interface Line {
  id: number; number: string; invoice_number: string | null; items_paise: number; shipping_paise: number; commission_paise: number;
  tcs_paise: number; net_paise: number; delivered_at: string; payable_at?: string; payout_hold_note?: string | null;
}
interface CoveredOrder { id: number; number: string; invoice_number: string | null; delivered_at: string | null; gross_paise: number; commission_paise: number; tcs_paise: number; net_paise: number }
interface Settlement {
  id: number; reference: string; batch_reference?: string | null; gross_paise: number; commission_paise: number; tcs_paise: number;
  refund_paise?: number; deposit_paise?: number; net_paise: number; fulfilment_count: number; created_at: string; orders?: CoveredOrder[];
}
interface Payouts {
  eligible_paise: number; holding_paise: number; in_transit_paise: number; in_transit_count?: number; paid_paise: number; paid_count?: number;
  return_window_days: number; eligible: Line[]; holding: Line[]; on_hold?: Line[]; on_hold_paise?: number;
  lifetime?: { gross_paise: number; commission_paise: number; tcs_paise: number; refund_paise: number; deposit_paise?: number; net_paise: number };
  deposit?: Deposit;
  history: Settlement[];
}

/** Which date column a table of lines shows after "Delivered". */
type Extra = "payable" | "hold" | "none";

function Lines({ lines, empty, find, extra }: { lines: Line[]; empty: string; find: string; extra: Extra }) {
  if (!lines.length) return <p className="card__body muted">{empty}</p>;
  lines = lines.filter((l) => matchesSearch(find, l.number) || matchesSearch(find, l.invoice_number ?? ""));
  if (!lines.length) return <NoMatches query={find} />;
  const total = (k: keyof Line) => lines.reduce((s, l) => s + Number(l[k] ?? 0), 0);
  return (
    <div className="table-wrap">
      <table className="table seller-lines">
        <thead>
          <tr>
            <th>Order</th><th>Invoice</th><th>Delivered</th>
            {extra === "payable" && <th>Payable from</th>}
            {extra === "hold" && <th>Reason</th>}
            <th className="right">Sale</th><th className="right">Commission</th><th className="right">TCS</th><th className="right">Net</th>
          </tr>
        </thead>
        <tbody>{lines.map((l) => (
          <tr key={l.id}>
            <td><Link to={`/seller/orders/${l.id}`} className="table-title pn">{l.number}</Link></td>
            <td className="pn">{l.invoice_number ?? "—"}</td>
            <td className="nowrap">{date(l.delivered_at)}</td>
            {extra === "payable" && <td className="nowrap">{l.payable_at ? date(l.payable_at) : "—"}</td>}
            {extra === "hold" && <td>{l.payout_hold_note ?? "—"}</td>}
            <td className="right">{rupees(l.items_paise + l.shipping_paise)}</td>
            <td className="right">− {rupees(l.commission_paise)}</td>
            <td className="right">− {rupees(l.tcs_paise)}</td>
            <td className="right strong">{rupees(l.net_paise)}</td>
          </tr>
        ))}</tbody>
        {lines.length > 1 && (
          <tfoot>
            <tr>
              <td colSpan={extra === "none" ? 3 : 4}>Total · {lines.length} orders</td>
              <td className="right">{rupees(total("items_paise") + total("shipping_paise"))}</td>
              <td className="right">− {rupees(total("commission_paise"))}</td>
              <td className="right">− {rupees(total("tcs_paise"))}</td>
              <td className="right">{rupees(total("net_paise"))}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

function SettlementRow({ p, open, onToggle }: { p: Settlement; open: boolean; onToggle: () => void }) {
  const orders = p.orders ?? [];
  return (
    <>
      <tr>
        <td className="pn strong">{p.reference}{p.batch_reference ? <span className="cell-sub">Batch {p.batch_reference}</span> : null}</td>
        <td className="nowrap">{date(p.created_at)}</td>
        <td className="right">{p.fulfilment_count}</td>
        <td className="right">{rupees(p.gross_paise)}</td>
        <td className="right">− {rupees(p.commission_paise)}</td>
        <td className="right">− {rupees(p.tcs_paise)}</td>
        <td className="right strong">{rupees(p.net_paise)}{(p.deposit_paise ?? 0) > 0 && <span className="cell-sub">{rupees(p.deposit_paise ?? 0)} kept for deposit</span>}</td>
        <td className="right">{orders.length > 0 && <Button size="sm" variant="ghost" aria-expanded={open} onClick={onToggle}>{open ? "Hide orders" : "Show orders"}</Button>}</td>
      </tr>
      {open && orders.length > 0 && (
        <tr className="seller-subrow">
          <td colSpan={8}>
            <table className="table seller-lines">
              <thead><tr><th>Order</th><th>Invoice</th><th>Delivered</th><th className="right">Sale</th><th className="right">Commission</th><th className="right">TCS</th><th className="right">Net</th></tr></thead>
              <tbody>{orders.map((o) => (
                <tr key={o.id}>
                  <td><Link to={`/seller/orders/${o.id}`} className="table-title pn">{o.number}</Link></td>
                  <td className="pn">{o.invoice_number ?? "—"}</td>
                  <td className="nowrap">{date(o.delivered_at)}</td>
                  <td className="right">{rupees(o.gross_paise)}</td>
                  <td className="right">− {rupees(o.commission_paise)}</td>
                  <td className="right">− {rupees(o.tcs_paise)}</td>
                  <td className="right">{rupees(o.net_paise)}</td>
                </tr>
              ))}</tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  );
}

export function PayoutsPage() {
  const q = useQuery<Payouts>("/api/seller/payouts");
  const [find, setFind] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const d = q.data;
  const history = d?.history.filter((p) => matchesSearch(find, p.reference) || (p.orders ?? []).some((o) => matchesSearch(find, o.number)));
  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  const onHold = d?.on_hold ?? [];
  const paidCount = d ? d.paid_count ?? d.history.length : 0;
  return (
    <>
      <PageHeader title="Payouts" subtitle={d ? `Orders become payable ${d.return_window_days} ${d.return_window_days === 1 ? "day" : "days"} after delivery. Settlements go to your registered bank account.` : undefined} />
      {!d ? <SkeletonKpis n={5} /> : (
        <div className="kpis" style={{ "--n": 5 }}>
          <div className="kpi"><span className="micro">Ready for payout</span><span className="kpi__value">{rupees(d.eligible_paise)}</span><span className="kpi__note">{d.eligible.length} orders</span></div>
          <div className={`kpi ${onHold.length ? "kpi--alert" : ""}`}><span className="micro">On hold</span><span className="kpi__value">{rupees(d.on_hold_paise ?? 0)}</span><span className="kpi__note">{onHold.length} orders</span></div>
          <div className="kpi"><span className="micro">In return window</span><span className="kpi__value">{rupees(d.holding_paise)}</span><span className="kpi__note">{d.holding.length} orders</span></div>
          <div className="kpi"><span className="micro">Not yet delivered</span><span className="kpi__value">{rupees(d.in_transit_paise)}</span><span className="kpi__note">{d.in_transit_count !== undefined ? `${d.in_transit_count} orders` : "Placed, packed or shipped"}</span></div>
          <div className="kpi"><span className="micro">Paid to date</span><span className="kpi__value">{rupees(d.paid_paise)}</span><span className="kpi__note">{paidCount} settlement{paidCount === 1 ? "" : "s"}</span></div>
        </div>
      )}
      <div className="stack-lg mt-5">
        {d?.lifetime && paidCount > 0 && (
          <Card title="Paid to date, breakdown" pad>
            <dl className="dl">
              <dt>Sales settled</dt><dd>{rupees(d.lifetime.gross_paise)}</dd>
              <dt>Commission deducted</dt><dd>− {rupees(d.lifetime.commission_paise)}</dd>
              <dt>TCS deducted</dt><dd>− {rupees(d.lifetime.tcs_paise)}</dd>
              {d.lifetime.refund_paise > 0 && <><dt>Refunds deducted</dt><dd>− {rupees(d.lifetime.refund_paise)}</dd></>}
              {(d.lifetime.deposit_paise ?? 0) > 0 && <><dt>Kept for security deposit</dt><dd>− {rupees(d.lifetime.deposit_paise ?? 0)}</dd></>}
              <dt>Paid to your bank</dt><dd className="strong">{rupees(d.lifetime.net_paise)}</dd>
            </dl>
            <p className="xs muted mt-4">TCS is deposited with the government against your GSTIN and can be claimed in your GST return.</p>
          </Card>
        )}
        {d?.deposit && <SellerDepositCard deposit={d.deposit} />}
        <FilterBox value={find} onChange={setFind} placeholder="Search order number, invoice or payout reference" />
        <Card title="Ready for the next payout">{d ? <Lines lines={d.eligible} find={find} extra="none" empty="Nothing is past the return window yet." /> : <SkeletonTable rows={3} cols={7} />}</Card>
        {onHold.length > 0 && (
          <Card title="On hold">
            <p className="card__body small muted">We are checking a problem with these orders. They are paid as soon as it is sorted out; your other orders are paid as usual.</p>
            <Lines lines={onHold} find={find} extra="hold" empty="" />
          </Card>
        )}
        <Card title="Waiting out the return window">{d ? <Lines lines={d.holding} find={find} extra="payable" empty="No delivered orders are inside the return window." /> : <SkeletonTable rows={3} cols={8} />}</Card>
        <Card title="Settlements">
          {!d && <SkeletonTable rows={3} cols={7} />}
          {d && d.history.length === 0 && <p className="card__body muted">Your settlements will be listed here with their bank reference.</p>}
          {d && d.history.length > 0 && history?.length === 0 && <NoMatches query={find} />}
          {history && history.length > 0 && (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Reference</th><th>Date</th><th className="right">Orders</th><th className="right">Gross</th><th className="right">Commission</th><th className="right">TCS</th><th className="right">Paid</th><th /></tr></thead>
              <tbody>{history.map((p) => <Fragment key={p.id}><SettlementRow p={p} open={open === p.id} onToggle={() => setOpen(open === p.id ? null : p.id)} /></Fragment>)}</tbody>
            </table></div>
          )}
          {d && paidCount > d.history.length && <p className="card__body xs muted">Showing the latest {d.history.length} of {paidCount} settlements. Paid to date covers all of them.</p>}
        </Card>
      </div>
    </>
  );
}
