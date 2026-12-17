// Cash on delivery refunds: returned COD shipments whose cash must go back to the buyer by UPI.
// The admin pays from Partzit's account, then records the UPI reference here; the buyer is told.
import { useState } from "react";
import { api, ApiError, errorMessage } from "../../lib/api";
import { date, dateTime, rupees } from "../../lib/format";
import { invalidate, useQuery } from "../../lib/query";
import { Link } from "../../lib/router";
import { useToast } from "../../state/app";
import { Alert, Button, Card, Dialog, Empty, ErrorState, Field, PageHeader, SkeletonTable, Tabs } from "../../ui/core";

export interface RefundRow {
  id: number; order_id: number; order_number: string; refund_due_paise: number; refund_due_at: string; refund_upi: string | null;
  refund_reference: string | null; refund_paid_at: string | null; return_reason: string | null; seller: string;
  buyer: string; buyer_email: string; buyer_phone: string | null; paid_by: string | null;
}
export interface RefundList { items: RefundRow[]; counts: { due: number; paid: number; due_paise: number } }

export function RefundsPage() {
  const [tab, setTab] = useState<"due" | "paid">("due");
  const q = useQuery<RefundList>("/api/admin/refunds", { status: tab }, { keepPrevious: true });
  const toast = useToast();
  const [pay, setPay] = useState<RefundRow | null>(null);
  const [reference, setReference] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const d = q.data;

  const save = async () => {
    if (!pay) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.post(`/api/admin/refunds/${pay.id}/paid`, { reference: reference.trim() });
      invalidate("/api/admin/refunds");
      toast("Refund recorded. The buyer has been told.");
      setPay(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.fields.reference ?? err.message : errorMessage(err));
    } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Refunds" subtitle="Cash on delivery orders that were returned. Send the money to the buyer's UPI ID from Partzit's account, then record the reference." />
      {d && d.counts.due > 0 && tab === "due" && (
        <div className="mb-4"><Alert kind="warn" title={`${rupees(d.counts.due_paise)} to send`}>{d.counts.due} {d.counts.due === 1 ? "buyer is" : "buyers are"} waiting. Buyers are told to expect the money within 3 working days.</Alert></div>
      )}
      <Card>
        <div className="card__body">
          <Tabs label="Refund status" value={tab} onChange={setTab} items={[{ value: "due", label: "To send", count: d?.counts.due }, { value: "paid", label: "Sent", count: d?.counts.paid }]} />
        </div>
        {q.error ? <ErrorState message={errorMessage(q.error)} onRetry={q.reload} /> : !d ? <SkeletonTable rows={4} cols={6} /> : d.items.length === 0 ? (
          <Empty title={tab === "due" ? "Nothing to send" : "No refunds sent yet"}>{tab === "due" ? "Returned cash on delivery orders show up here." : null}</Empty>
        ) : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Order</th><th>Buyer</th><th>Send to</th><th className="right">Amount</th><th>{tab === "due" ? "Due since" : "Sent"}</th><th /></tr></thead>
            <tbody>{d.items.map((r) => (
              <tr key={r.id}>
                <td><Link to={`/admin/orders/${r.order_id}`} className="pn strong">{r.order_number}</Link><span className="cell-sub">{r.seller}</span></td>
                <td>{r.buyer}<span className="cell-sub">{[r.buyer_phone, r.buyer_email].filter(Boolean).join(" · ")}</span></td>
                <td className="pn">{r.refund_upi ?? <span className="muted">No UPI ID: contact the buyer</span>}</td>
                <td className="right strong nowrap">{rupees(r.refund_due_paise)}</td>
                <td className="nowrap">{tab === "due" ? date(r.refund_due_at) : <>{dateTime(r.refund_paid_at ?? "")}<span className="cell-sub pn">{r.refund_reference}{r.paid_by ? ` · ${r.paid_by}` : ""}</span></>}</td>
                <td className="right">{tab === "due" && <Button size="sm" variant="primary" onClick={() => { setPay(r); setReference(""); setError(undefined); }}>Mark sent</Button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      <Dialog open={pay !== null} onClose={() => setPay(null)} title="Record refund sent"
        footer={<><Button variant="ghost" onClick={() => setPay(null)}>Back</Button><Button variant="primary" busy={busy} disabled={reference.trim().length < 4} onClick={() => void save()}>Save</Button></>}>
        {pay && (
          <div className="stack">
            <dl className="dl">
              <dt>Order</dt><dd className="pn">{pay.order_number}</dd>
              <dt>Buyer</dt><dd>{pay.buyer}</dd>
              <dt>Send to</dt><dd className="pn strong">{pay.refund_upi ?? "No UPI ID given"}</dd>
              <dt>Amount</dt><dd className="strong">{rupees(pay.refund_due_paise)}</dd>
            </dl>
            <p className="small">Send the money first. Check the name your UPI app shows matches the buyer before paying.</p>
            <Field label="UPI / bank reference number" error={error}>{(p) => <input className="input" {...p} maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} />}</Field>
          </div>
        )}
      </Dialog>
    </>
  );
}
