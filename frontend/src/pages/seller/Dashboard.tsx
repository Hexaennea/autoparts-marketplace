import { LuArrowRight, LuPlus } from "react-icons/lu";
import { date, dateTime, rupees, rupeesShort } from "../../lib/format";
import { useQuery } from "../../lib/query";
import { Link } from "../../lib/router";
import { StatusBadge, SummaryRows } from "../../ui/commerce";
import { DailyBars } from "../../ui/chart";
import { Button, Card, ErrorState, PageHeader, SkeletonChart, SkeletonKpis, SkeletonList } from "../../ui/core";

interface Dashboard {
  kpis: {
    sales_30d: number; orders_30d: number; to_ship: number; to_pack?: number; packed?: number; returns_open: number; active_listings: number;
    pending_listings: number; rejected_listings: number; low_stock: number; low_stock_threshold?: number;
  };
  series: { day: string; sales_paise: number; orders: number }[];
  top_products: { product_id: number; title: string; part_number: string; units: number; revenue: number }[];
  queue: { id: number; status: string; status_label: string; items_paise: number; created_at: string; number: string; ship_city: string; units: number }[];
  breakdown?: { status: string; label: string; orders: number; value_paise: number; counted_in_sales: boolean }[];
  earnings?: { items_paise: number; shipping_paise: number; commission_paise: number; tcs_paise: number; net_paise: number };
  rates?: { orders: number; cancelled: number; returns: number };
  payout?: {
    due_now_paise: number; due_now_count: number; on_hold_paise: number; on_hold_count: number; in_window_paise: number; in_window_count: number;
    next_payable_at: string | null; next_payable_paise: number; next_payable_count: number; return_window_days: number;
  };
}

function pct(n: number, of: number): string {
  if (!of) return "0%";
  return `${((n / of) * 100).toFixed(1).replace(/\.0$/, "")}%`;
}

const orders = (n: number) => `${n} order${n === 1 ? "" : "s"}`;

export function SellerDashboard() {
  const q = useQuery<Dashboard>("/api/seller/dashboard");
  const d = q.data;
  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  const counted = d?.breakdown?.filter((b) => b.counted_in_sales) ?? [];
  const excluded = d?.breakdown?.filter((b) => !b.counted_in_sales) ?? [];
  return (
    <>
      <PageHeader
        title="Overview"
        subtitle="Last 30 days"
        actions={<Button to="/seller/listings/new" variant="primary" icon={LuPlus}>New listing</Button>}
      />
      {!d ? <SkeletonKpis n={4} /> : (
        <div className="kpis" style={{ "--n": 4 }}>
          <div className="kpi"><span className="micro">Sales · 30 days</span><span className="kpi__value">{rupeesShort(d.kpis.sales_30d)}</span><span className="kpi__note">{orders(d.kpis.orders_30d)}</span></div>
          <Link to="/seller/orders" className={`kpi ${d.kpis.to_ship ? "kpi--alert" : ""}`}>
            <span className="micro">To pack &amp; ship</span><span className="kpi__value">{d.kpis.to_ship}</span>
            {d.kpis.to_pack !== undefined && <span className="kpi__note">{d.kpis.to_pack} to pack · {d.kpis.packed ?? 0} to ship</span>}
          </Link>
          <Link to="/seller/orders?status=returns" className={`kpi ${d.kpis.returns_open ? "kpi--alert" : ""}`}><span className="micro">Return requests</span><span className="kpi__value">{d.kpis.returns_open}</span></Link>
          <Link to="/seller/payouts" className="kpi">
            <span className="micro">Payout due now</span><span className="kpi__value">{rupeesShort(d.payout?.due_now_paise ?? 0)}</span>
            {d.payout && <span className="kpi__note">{orders(d.payout.due_now_count)}</span>}
          </Link>
        </div>
      )}
      <div className="grid-2 mt-5">
        <Card title="Sales, last 30 days">
          {d ? <DailyBars points={d.series.map((s) => ({ day: s.day, value: s.sales_paise }))} format={rupeesShort} label="Sales" /> : <SkeletonChart />}
        </Card>
        <Card title="Needs your attention" actions={<Link to="/seller/orders" className="small">All orders</Link>}>
          {!d && <SkeletonList rows={4} />}
          {d && d.queue.length === 0 && <p className="card__body muted">You're all caught up — no orders waiting.</p>}
          <ul className="queue">
            {d?.queue.map((o) => (
              <li key={o.id}>
                <Link to={`/seller/orders/${o.id}`}>
                  <div className="grow"><div className="strong pn">{o.number}</div><div className="xs muted">{o.units} item{o.units === 1 ? "" : "s"} · {o.ship_city} · {dateTime(o.created_at)}</div></div>
                  <StatusBadge status={o.status} />
                  <LuArrowRight aria-hidden="true" size={16} />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <div className="grid-2--even grid-2 mt-5">
        <Card title="Orders by status, 30 days">
          {!d && <SkeletonList rows={5} />}
          {d?.breakdown && (
            <div className="table-wrap">
              <table className="table table--tight table--keep">
                <thead><tr><th>Status</th><th className="right">Orders</th><th className="right">Item value</th></tr></thead>
                <tbody>
                  {counted.map((b) => <tr key={b.status}><td><StatusBadge status={b.status} label={b.label} /></td><td className="right">{b.orders}</td><td className="right">{rupees(b.value_paise)}</td></tr>)}
                  <tr className="seller-total"><td>Sales</td><td className="right">{counted.reduce((n, b) => n + b.orders, 0)}</td><td className="right">{rupees(counted.reduce((n, b) => n + b.value_paise, 0))}</td></tr>
                  {excluded.map((b) => <tr key={b.status} className="seller-excluded"><td><StatusBadge status={b.status} label={b.label} /></td><td className="right">{b.orders}</td><td className="right">{rupees(b.value_paise)}</td></tr>)}
                </tbody>
              </table>
            </div>
          )}
          {d?.rates && (
            <p className="card__body small">
              Cancelled {pct(d.rates.cancelled, d.rates.orders)} · Returned or return requested {pct(d.rates.returns, d.rates.orders)} of {orders(d.rates.orders)}
            </p>
          )}
        </Card>
        <Card title="Earnings, 30 days" pad>
          {!d && <SkeletonList rows={5} />}
          {d?.earnings && (
            <>
              <SummaryRows
                rows={[
                  { label: "Items sold", value: rupees(d.earnings.items_paise) },
                  { label: "Delivery charged", value: rupees(d.earnings.shipping_paise) },
                  { label: "Commission", value: `− ${rupees(d.earnings.commission_paise)}` },
                  { label: "TCS (1% under GST)", value: `− ${rupees(d.earnings.tcs_paise)}` },
                ]}
                total={{ label: "Net earnings", value: rupees(d.earnings.net_paise) }}
              />
              <p className="xs muted mt-2">Includes orders still on the way. Cancelled and returned orders are not counted.</p>
            </>
          )}
        </Card>
      </div>
      <div className="grid-2--even grid-2 mt-5">
        <Card title="Best sellers, 30 days">
          {!d && <SkeletonList rows={5} lead />}
          {d && d.top_products.length === 0 && <p className="card__body muted">Sales will appear here.</p>}
          <ol className="rank">
            {d?.top_products.map((p) => (
              <li key={p.product_id}><span className="grow"><Link to={`/seller/listings/${p.product_id}`} className="table-title">{p.title}</Link><span className="cell-sub pn">{p.part_number}</span></span><span className="nowrap">{p.units} sold</span><span className="strong nowrap">{rupees(p.revenue)}</span></li>
            ))}
          </ol>
        </Card>
        <div className="stack-lg">
          <Card title="Payouts" actions={<Link to="/seller/payouts" className="small">All payouts</Link>} pad>
            {!d && <SkeletonList rows={4} />}
            {d?.payout && (
              <dl className="dl">
                <dt>Due now</dt><dd>{rupees(d.payout.due_now_paise)} · {orders(d.payout.due_now_count)}</dd>
                {d.payout.on_hold_count > 0 && <><dt>On hold</dt><dd>{rupees(d.payout.on_hold_paise)} · {orders(d.payout.on_hold_count)}</dd></>}
                <dt>In return window</dt><dd>{rupees(d.payout.in_window_paise)} · {orders(d.payout.in_window_count)}</dd>
                <dt>Next payable</dt>
                <dd>{d.payout.next_payable_at ? `${rupees(d.payout.next_payable_paise)} on ${date(d.payout.next_payable_at)}` : "Nothing waiting"}</dd>
              </dl>
            )}
          </Card>
          <Card title="Listing health">
            {!d && <SkeletonList rows={4} />}
            {d && (
              <ul className="queue">
                <li><Link to="/seller/listings?status=active"><span className="grow">Live</span><StatusBadge status="active" label={String(d.kpis.active_listings)} /></Link></li>
                <li><Link to="/seller/listings?status=rejected"><span className="grow">Need changes after review</span><StatusBadge status={d.kpis.rejected_listings ? "rejected" : "active"} label={String(d.kpis.rejected_listings)} /></Link></li>
                <li><Link to="/seller/listings?status=pending"><span className="grow">Waiting for review</span><StatusBadge status="pending" label={String(d.kpis.pending_listings)} /></Link></li>
                <li><Link to="/seller/listings?status=low_stock"><span className="grow">Live with {d.kpis.low_stock_threshold ?? 3} or fewer in stock</span><StatusBadge status={d.kpis.low_stock ? "pending" : "active"} label={String(d.kpis.low_stock)} /></Link></li>
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
