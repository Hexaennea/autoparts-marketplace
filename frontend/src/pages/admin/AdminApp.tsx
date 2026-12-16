import { LuArrowRight, LuBell, LuCar, LuChartColumn, LuClipboardCheck, LuHistory, LuPackage, LuPalette, LuSettings, LuShieldAlert, LuShieldCheck, LuStore, LuUsers, LuUndo2, LuWallet, LuWrench, LuMegaphone } from "react-icons/lu";
import { OfferPopupPage } from "./OfferPopup";
import { type RefundList, RefundsPage } from "./Refunds";
import { PortalClaimPage, PortalClaimsPage } from "../Warranty";
import { PortalLayout } from "../../layouts/PortalLayout";
import { rupees, rupeesShort } from "../../lib/format";
import { useQuery } from "../../lib/query";
import { Link, Routes } from "../../lib/router";
import { useAuth } from "../../state/app";
import { DailyBars } from "../../ui/chart";
import { Card, ErrorState, PageHeader, SkeletonChart, SkeletonKpis, SkeletonList } from "../../ui/core";
import { NotFound } from "../store/NotFound";
import { NotificationsPage, useUnreadCount } from "../../ui/notifications";
import { CatalogPage } from "./Catalog";
import { ThemePage } from "./Theme";
import { AdminListingPage, AdminOrderPage, AdminOrdersPage, ModerationPage, SettingsPage } from "./Operations";
import { MechanicsAdminPage, PayoutsAdminPage } from "./Trade";
import { AuditPage, MoneyRows, SellerReviewPage, SellersPage, SHIPMENT_ORDER, UsersPage } from "./People";
import { StatusBadge } from "../../ui/commerce";
import { AdminsPage, ChoosePasswordPage } from "./Admins";

interface Dash {
  kpis: {
    gmv_30d: number; commission_30d: number; orders_30d: number; new_buyers_30d: number; active_sellers: number; pending_sellers: number; pending_mechanics?: number;
    pending_listings: number; active_listings: number; open_returns: number; late_shipments: number;
    // 30-day breakdown (added later; optional so an older server still renders).
    net_commission_30d?: number; commission_delivered_30d?: number; cancelled_paise_30d?: number; returned_paise_30d?: number; refunds_30d?: number;
    cod_outstanding_paise?: number; cod_outstanding_orders?: number; payouts_paid_30d?: number; payouts_count_30d?: number; payouts_due_paise?: number; late_orders?: number;
  };
  status_30d?: { status: string; shipments: number; orders: number; value_paise: number }[];
  series: { day: string; gmv_paise: number; orders: number }[];
  top_sellers: { id: number; display_name: string; city: string; sales: number; orders: number }[];
  top_categories: { name: string; sales: number }[];
}

function Dashboard() {
  const q = useQuery<Dash>("/api/admin/dashboard");
  const d = q.data;
  if (q.error) return <ErrorState message={q.error.message} onRetry={q.reload} />;
  const k = d?.kpis;
  const queues = k ? [
    { to: "/admin/sellers?status=pending", label: "Sellers waiting for verification", n: k.pending_sellers },
    { to: "/admin/mechanics?status=pending", label: "Mechanics waiting for approval", n: k.pending_mechanics ?? 0 },
    { to: "/admin/listings?status=pending", label: "Listings waiting for review", n: k.pending_listings },
    { to: "/admin/orders?status=returns", label: "Open return requests", n: k.open_returns },
    { to: "/admin/orders?status=late", label: "Orders not shipped after 2 days", n: k.late_orders ?? k.late_shipments },
  ] : [];
  const statusRows = d ? SHIPMENT_ORDER.map((s) => d.status_30d?.find((r) => r.status === s) ?? { status: s, shipments: 0, orders: 0, value_paise: 0 }) : [];
  const commissionDelivered = k?.commission_delivered_30d ?? 0;
  const netCommission = k?.net_commission_30d ?? k?.commission_30d ?? 0;
  return (
    <>
      <PageHeader title="Marketplace overview" subtitle="Last 30 days. Unpaid checkouts, cancelled and returned orders are left out of sales." />
      {!k ? <SkeletonKpis n={4} /> : (
        <div className="kpis" style={{ "--n": 4 }}>
          <div className="kpi"><span className="micro">Sales (GMV)</span><span className="kpi__value">{rupeesShort(k.gmv_30d)}</span><span className="kpi__note">{k.orders_30d} orders placed</span></div>
          <div className="kpi"><span className="micro">Commission earned</span><span className="kpi__value">{rupeesShort(netCommission)}</span><span className="kpi__note">{rupeesShort(commissionDelivered)} on delivered orders</span></div>
          <Link to="/admin/payouts" className="kpi"><span className="micro">Paid to sellers</span><span className="kpi__value">{rupeesShort(k.payouts_paid_30d ?? 0)}</span><span className="kpi__note">{rupeesShort(k.payouts_due_paise ?? 0)} due now</span></Link>
          <Link to="/admin/users?status=buyer" className="kpi"><span className="micro">New shoppers</span><span className="kpi__value">{k.new_buyers_30d}</span><span className="kpi__note">{k.active_sellers} active sellers · {k.active_listings} live listings</span></Link>
        </div>
      )}
      <div className="grid-2 mt-5">
        <Card title="Gross merchandise value per day">
          {d ? <DailyBars points={d.series.map((s) => ({ day: s.day, value: s.gmv_paise }))} format={rupeesShort} label="GMV" /> : <SkeletonChart />}
        </Card>
        <Card title="Work queues">
          {!d && <SkeletonList rows={5} />}
          <ul className="queue">
            {queues.map((x) => (
              <li key={x.to}><Link to={x.to}><span className="grow">{x.label}</span><span className={`kpi__value kpi__value--sm ${x.n ? "warn-text" : "muted"}`}>{x.n}</span><LuArrowRight aria-hidden="true" size={16} /></Link></li>
            ))}
          </ul>
        </Card>
      </div>
      <div className="grid-2 grid-2--even mt-5">
        <Card title="Orders by status">
          {!d && <SkeletonList rows={6} trail={false} />}
          {d && (
            <div className="table-wrap"><table className="table table--tight table--keep">
              <thead><tr><th>Status</th><th className="right">Orders</th><th className="right">Value</th></tr></thead>
              <tbody>{statusRows.map((r) => (
                <tr key={r.status}><td><StatusBadge status={r.status} /></td><td className="right">{r.orders}</td><td className="right">{rupees(r.value_paise)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </Card>
        <Card title="Money breakdown" pad>
          {!k ? <SkeletonList rows={6} trail={false} /> : (
            <MoneyRows rows={[
              { label: "Commission on delivered orders", value: rupees(commissionDelivered) },
              { label: "Commission on orders not yet delivered", value: rupees(Math.max(0, netCommission - commissionDelivered)) },
              { label: "Net commission", value: rupees(netCommission), total: true },
              { label: "Cancelled orders value", value: rupees(k.cancelled_paise_30d ?? 0), muted: true },
              { label: "Returned orders value", value: rupees(k.returned_paise_30d ?? 0), muted: true },
              { label: "Refunded to buyers", value: rupees(k.refunds_30d ?? 0), muted: true },
              { label: <>Cash on delivery to collect<span className="cell-sub">{k.cod_outstanding_orders ?? 0} orders, all dates</span></>, value: rupees(k.cod_outstanding_paise ?? 0) },
              { label: <>Paid to sellers<span className="cell-sub">{k.payouts_count_30d ?? 0} payouts</span></>, value: rupees(k.payouts_paid_30d ?? 0) },
              { label: <Link to="/admin/payouts">Payouts due now</Link>, value: rupees(k.payouts_due_paise ?? 0) },
            ]} />
          )}
        </Card>
      </div>
      <div className="grid-2 grid-2--even mt-5">
        <Card title="Top sellers">
          {!d && <SkeletonList rows={5} lead />}
          <ol className="rank">{d?.top_sellers.map((s) => <li key={s.id}><span className="grow"><Link to={`/admin/sellers/${s.id}`} className="table-title">{s.display_name}</Link><span className="cell-sub">{s.orders} orders</span></span><strong>{rupees(s.sales)}</strong></li>)}</ol>
        </Card>
        <Card title="Top categories">
          {!d && <SkeletonList rows={5} lead trail={false} />}
          <ol className="rank">{d?.top_categories.map((c) => <li key={c.name}><span className="grow">{c.name}</span><strong>{rupees(c.sales)}</strong></li>)}</ol>
        </Card>
      </div>
    </>
  );
}

export default function AdminApp() {
  const { user } = useAuth();
  // Until a new (or reset) admin picks their own password, the server refuses the admin API.
  if (user?.must_change_password) return <ChoosePasswordPage />;
  return <AdminPortal superAdmin={Boolean(user?.is_super_admin)} />;
}

function AdminPortal({ superAdmin }: { superAdmin: boolean }) {
  const q = useQuery<Dash>("/api/admin/dashboard");
  const k = q.data?.kpis;
  const unread = useUnreadCount();
  const claims = useQuery<{ counts: { escalated: number } }>("/api/admin/warranty", { status: "escalated", per_page: 1 }).data?.counts.escalated;
  const refunds = useQuery<RefundList>("/api/admin/refunds", { status: "due" }).data?.counts.due;
  return (
    <PortalLayout
      area="Admin"
      nav={[
        { to: "/admin", label: "Overview", icon: LuChartColumn, exact: true },
        { to: "/admin/sellers", label: "Sellers", icon: LuStore, badge: k?.pending_sellers },
        { to: "/admin/mechanics", label: "Mechanics", icon: LuWrench, badge: k?.pending_mechanics },
        { to: "/admin/listings", label: "Listing review", icon: LuClipboardCheck, badge: k?.pending_listings },
        { to: "/admin/orders", label: "Orders", icon: LuPackage, badge: k?.open_returns },
        { to: "/admin/warranty", label: "Warranty claims", icon: LuShieldAlert, badge: claims || undefined },
        { to: "/admin/notifications", label: "Notifications", icon: LuBell, badge: unread || undefined },
        { to: "/admin/payouts", label: "Payouts", icon: LuWallet },
        { to: "/admin/refunds", label: "Refunds", icon: LuUndo2, badge: refunds || undefined },
        { to: "/admin/catalog", label: "Vehicles & catalogue", icon: LuCar },
        { to: "/admin/users", label: "Users", icon: LuUsers },
        ...(superAdmin ? [{ to: "/admin/admins", label: "Admins", icon: LuShieldCheck }] : []),
        { to: "/admin/audit", label: "Audit log", icon: LuHistory },
        { to: "/admin/offer-popup", label: "Offer popup", icon: LuMegaphone },
        { to: "/admin/settings", label: "Settings", icon: LuSettings },
        ...(superAdmin ? [{ to: "/admin/theme", label: "Theme", icon: LuPalette }] : []),
      ]}
    >
      <Routes
        fallback={<NotFound />}
        routes={[
          { path: "/admin", render: () => <Dashboard /> },
          { path: "/admin/sellers", render: () => <SellersPage /> },
          { path: "/admin/sellers/:id", render: (p) => <SellerReviewPage id={Number(p.id)} /> },
          { path: "/admin/listings", render: () => <ModerationPage /> },
          { path: "/admin/listings/:id", render: (p) => <AdminListingPage id={Number(p.id)} /> },
          { path: "/admin/orders", render: () => <AdminOrdersPage /> },
          { path: "/admin/orders/:id", render: (p) => <AdminOrderPage id={Number(p.id)} /> },
          { path: "/admin/notifications", render: () => <NotificationsPage /> },
          { path: "/admin/payouts", render: () => <PayoutsAdminPage /> },
          { path: "/admin/refunds", render: () => <RefundsPage /> },
          { path: "/admin/warranty", render: () => <PortalClaimsPage side="admin" /> },
          { path: "/admin/warranty/:id", render: (p) => <PortalClaimPage side="admin" id={Number(p.id)} /> },
          { path: "/admin/mechanics", render: () => <MechanicsAdminPage /> },
          { path: "/admin/catalog", render: () => <CatalogPage /> },
          { path: "/admin/users", render: () => <UsersPage /> },
          ...(superAdmin ? [{ path: "/admin/admins", render: () => <AdminsPage /> }] : []),
          { path: "/admin/audit", render: () => <AuditPage /> },
          { path: "/admin/offer-popup", render: () => <OfferPopupPage /> },
          { path: "/admin/settings", render: () => <SettingsPage /> },
          ...(superAdmin ? [{ path: "/admin/theme", render: () => <ThemePage /> }] : []),
        ]}
      />
    </PortalLayout>
  );
}
