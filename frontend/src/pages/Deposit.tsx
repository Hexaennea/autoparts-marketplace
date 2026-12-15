// Seller security deposit card: balance against the target, what was kept and what was paid out of
// it. Sellers see it on Payouts; admins see it on the seller page and can record a payment from the
// seller, return the deposit or correct it.
import { useState } from "react";
import { api, ApiError, errorMessage } from "../lib/api";
import { date, parseRupees, rupees } from "../lib/format";
import { invalidate, useQuery } from "../lib/query";
import { useToast } from "../state/app";
import { Alert, Button, Card, Dialog, Field, SkeletonList } from "../ui/core";

export interface Deposit {
  balance_paise: number; target_paise: number; rate_bps: number; owed_since: string | null;
  entries: { id: number; kind: string; label: string; amount_paise: number; note: string | null; created_at: string; payout_reference: string | null; claim_ref: string | null; by: string | null }[];
}

function Ledger({ d }: { d: Deposit }) {
  if (!d.entries.length) return <p className="small muted mt-4">Nothing kept yet. It starts with the next payout.</p>;
  return (
    <div className="table-wrap mt-4"><table className="table">
      <thead><tr><th>Date</th><th>What</th><th className="right">Amount</th></tr></thead>
      <tbody>{d.entries.map((e) => (
        <tr key={e.id}>
          <td className="nowrap">{date(e.created_at)}</td>
          <td>{e.label}<span className="cell-sub">{[e.claim_ref, e.payout_reference && !e.note?.includes(e.payout_reference) ? e.payout_reference : null, e.note].filter(Boolean).join(" · ")}</span></td>
          <td className={`right nowrap ${e.amount_paise < 0 ? "bad-text" : ""}`}>{e.amount_paise < 0 ? `− ${rupees(-e.amount_paise)}` : `+ ${rupees(e.amount_paise)}`}</td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}

function Summary({ d, seller }: { d: Deposit; seller: boolean }) {
  const owed = d.balance_paise < 0;
  const pct = d.target_paise > 0 ? Math.max(0, Math.min(100, (d.balance_paise / d.target_paise) * 100)) : 0;
  return (
    <>
      {owed && (
        <div className="mb-3"><Alert kind="bad" title={`${seller ? "You owe" : "Owes"} Partzit ${rupees(-d.balance_paise)}`}>
          Warranty refunds went past the deposit{d.owed_since ? ` on ${date(d.owed_since)}` : ""}. The next payout pays this back first{seller ? ", or pay it by UPI / bank transfer and tell Partzit support." : ". You can also record a payment the seller made."}
        </Alert></div>
      )}
      <div className="row row--between row--wrap">
        <div><div className="micro">Deposit held</div><div className="kpi__value">{rupees(Math.max(0, d.balance_paise))}</div></div>
        <div className="right"><div className="micro">Deposit amount</div><div className="strong">{d.target_paise ? rupees(d.target_paise) : "Off"}</div></div>
      </div>
      {d.target_paise > 0 && <div className="deposit-bar mt-2" role="img" aria-label={`${Math.round(pct)}% of the deposit held`}><span style={{ width: `${pct}%` }} /></div>}
      <p className="xs muted mt-2">
        {d.target_paise === 0 ? "No deposit is kept from payouts."
          : d.balance_paise >= d.target_paise ? "The deposit is full: payouts are paid in full."
          : `${d.rate_bps / 100}% of each payout is kept until the deposit reaches ${rupees(d.target_paise)}.`}{" "}
        Warranty refunds that Partzit pays to buyers come out of it. {seller ? "It is returned when you stop selling on Partzit and your last warranties end." : ""}
      </p>
    </>
  );
}

/** Seller payouts page. */
export function SellerDepositCard({ deposit }: { deposit: Deposit }) {
  return <Card title="Security deposit" pad><Summary d={deposit} seller /><Ledger d={deposit} /></Card>;
}

/** Admin seller page, with payment / return / correction. */
export function AdminDepositCard({ sellerId }: { sellerId: number }) {
  const path = `/api/admin/sellers/${sellerId}/deposit`;
  const q = useQuery<Deposit>(path);
  const toast = useToast();
  const [kind, setKind] = useState<"" | "seller_payment" | "release" | "adjustment">("");
  const [form, setForm] = useState({ amount: "", note: "", add: true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const d = q.data;
  const open = (k: typeof kind) => {
    const fill = k === "seller_payment" && d && d.balance_paise < 0 ? String(-d.balance_paise / 100) : k === "release" && d && d.balance_paise > 0 ? String(d.balance_paise / 100) : "";
    setForm({ amount: fill, note: "", add: true });
    setErrors({});
    setKind(k);
  };
  const save = async () => {
    const amount = parseRupees(form.amount);
    if (!amount) { setErrors({ amount_paise: "Enter an amount." }); return; }
    setBusy(true);
    try {
      q.mutate(await api.post<Deposit>(path, { kind, amount_paise: amount, note: form.note, add: form.add }));
      invalidate("/api/admin/payouts");
      toast("Deposit updated.");
      setKind("");
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fields);
      toast(errorMessage(err), "bad");
    } finally { setBusy(false); }
  };
  const titles = { seller_payment: "Seller paid Partzit", release: "Return deposit to seller", adjustment: "Correct the deposit" };
  return (
    <Card title="Security deposit" pad>
      {!d && <SkeletonList rows={3} />}
      {d && (
        <>
          <Summary d={d} seller={false} />
          <div className="row row--wrap mt-3" style={{ "--gap": "8px" }}>
            {d.balance_paise < 0 && <Button size="sm" variant="primary" onClick={() => open("seller_payment")}>Record payment from seller</Button>}
            {d.balance_paise > 0 && <Button size="sm" onClick={() => open("release")}>Return deposit</Button>}
            <Button size="sm" variant="ghost" onClick={() => open("adjustment")}>Correct</Button>
          </div>
          <Ledger d={d} />
        </>
      )}
      <Dialog open={kind !== ""} onClose={() => setKind("")} title={kind ? titles[kind] : ""}
        footer={<><Button variant="ghost" onClick={() => setKind("")}>Back</Button><Button variant="primary" busy={busy} disabled={!form.amount || form.note.trim().length < 3} onClick={() => void save()}>Save</Button></>}>
        <div className="stack">
          {kind === "release" && <p className="small">Send this amount to the seller's bank first, then record it here. Return the deposit only when the seller has stopped selling and their last warranties have ended.</p>}
          {kind === "seller_payment" && <p className="small">The seller paid what they owed by UPI or bank transfer. Check it reached Partzit's account first.</p>}
          {kind === "adjustment" && (
            <div className="row" style={{ "--gap": "16px" }}>
              <label className="toggle"><input type="radio" checked={form.add} onChange={() => setForm({ ...form, add: true })} />Add to deposit</label>
              <label className="toggle"><input type="radio" checked={!form.add} onChange={() => setForm({ ...form, add: false })} />Take from deposit</label>
            </div>
          )}
          <Field label="Amount (₹)" error={errors.amount_paise}>{(p) => <input className="input" {...p} inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />}</Field>
          <Field label={kind === "adjustment" ? "Reason" : "UPI / bank reference"} error={errors.note}>{(p) => <input className="input" {...p} maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />}</Field>
        </div>
      </Dialog>
    </Card>
  );
}
