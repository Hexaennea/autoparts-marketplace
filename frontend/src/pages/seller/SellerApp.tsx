import { LuBell, LuChartColumn, LuFileSpreadsheet, LuPackage, LuSettings, LuShieldCheck, LuTag, LuWallet } from "react-icons/lu";
import { PortalLayout } from "../../layouts/PortalLayout";
import { useQuery } from "../../lib/query";
import { Routes } from "../../lib/router";
import { useAuth } from "../../state/app";
import { Alert } from "../../ui/core";
import { NotificationsPage, useUnreadCount } from "../../ui/notifications";
import { NotFound } from "../store/NotFound";
import { SellerDashboard } from "./Dashboard";
import { ImportPage } from "./Import";
import { ListingEditor } from "./ListingEditor";
import { ListingsPage } from "./Listings";
import { SellerOrderPage, SellerOrdersPage } from "./Orders";
import { PayoutsPage } from "./Payouts";
import { PortalClaimPage, PortalClaimsPage } from "../Warranty";
import { SellerSettings } from "./Settings";
import "../../styles/seller.css";

export default function SellerApp() {
  const { user } = useAuth();
  const counts = useQuery<{ kpis: { to_ship: number; returns_open: number } }>("/api/seller/dashboard");
  const status = user?.seller?.status;
  const unread = useUnreadCount();
  const banner =
    status && status !== "approved" ? (
      <div className="portal-banner">
        <Alert kind={status === "pending" ? "info" : "warn"} title={status === "pending" ? "Your seller account is being verified" : `Seller account ${status}`}>
          {status === "pending"
            ? "We're checking your GSTIN and bank details. You can prepare draft listings now; submitting them for review unlocks after approval."
            : user?.seller?.note ?? "Contact support to resolve this."}
        </Alert>
      </div>
    ) : undefined;
  const k = counts.data?.kpis;
  const claims = useQuery<{ counts: { active: number } }>("/api/seller/warranty", { status: "active", per_page: 1 }).data?.counts.active;

  return (
    <PortalLayout
      area="Seller"
      banner={banner}
      nav={[
        { to: "/seller", label: "Overview", icon: LuChartColumn, exact: true },
        { to: "/seller/orders", label: "Orders", icon: LuPackage, badge: k ? k.to_ship + k.returns_open : undefined },
        { to: "/seller/listings", label: "Listings", icon: LuTag },
        { to: "/seller/import", label: "Bulk import", icon: LuFileSpreadsheet },
        { to: "/seller/warranty", label: "Warranty claims", icon: LuShieldCheck, badge: claims || undefined },
        { to: "/seller/payouts", label: "Payouts", icon: LuWallet },
        { to: "/seller/notifications", label: "Notifications", icon: LuBell, badge: unread || undefined },
        { to: "/seller/settings", label: "Shop settings", icon: LuSettings },
      ]}
    >
      <Routes
        fallback={<NotFound />}
        routes={[
          { path: "/seller", render: () => <SellerDashboard /> },
          { path: "/seller/orders", render: () => <SellerOrdersPage /> },
          { path: "/seller/orders/:id", render: (p) => <SellerOrderPage id={Number(p.id)} /> },
          { path: "/seller/listings", render: () => <ListingsPage /> },
          { path: "/seller/listings/new", render: () => <ListingEditor /> },
          { path: "/seller/listings/:id", render: (p) => <ListingEditor id={Number(p.id)} /> },
          { path: "/seller/import", render: () => <ImportPage /> },
          { path: "/seller/payouts", render: () => <PayoutsPage /> },
          { path: "/seller/warranty", render: () => <PortalClaimsPage side="seller" /> },
          { path: "/seller/warranty/:id", render: (p) => <PortalClaimPage side="seller" id={Number(p.id)} /> },
          { path: "/seller/settings", render: () => <SellerSettings /> },
          { path: "/seller/notifications", render: () => <NotificationsPage /> },
        ]}
      />
    </PortalLayout>
  );
}
