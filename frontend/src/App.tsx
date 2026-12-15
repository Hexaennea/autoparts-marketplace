import { Suspense, lazy } from "react";
import { MyClaimPage, MyClaimsPage } from "./pages/Warranty";
import type { ReactNode } from "react";
import { StoreLayout } from "./layouts/StoreLayout";
import { Redirect, Routes, useRouter } from "./lib/router";
import { AccountPage } from "./pages/store/Account";
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage } from "./pages/store/Auth";
import { CartPage } from "./pages/store/Cart";
import { CheckoutPage, PaymentPage } from "./pages/store/Checkout";
import { HomePage } from "./pages/store/Home";
import { NotFound } from "./pages/store/NotFound";
import { OrderPage, OrdersPage } from "./pages/store/Orders";
import { ProductPage } from "./pages/store/Product";
import { SearchPage } from "./pages/store/Search";
import { PartSheetPage, PartsHubPage } from "./pages/store/Parts";
import { SellPage } from "./pages/store/Sell";
import { useAuth } from "./state/app";
import { Skeleton } from "./ui/core";
import { NotificationsPage } from "./ui/notifications";
import type { Role } from "./lib/types";

const SellerApp = lazy(() => import("./pages/seller/SellerApp"));
const AdminApp = lazy(() => import("./pages/admin/AdminApp"));
const MechanicApp = lazy(() => import("./pages/mechanic/MechanicApp"));

function PageLoading() {
  return (
    <div className="page-loading" role="status" aria-live="polite">
      <span className="page-loading__bar" />
      <span className="sr-only">Loading</span>
    </div>
  );
}

/** Store page placeholder while the sign-in check finishes: a title and a few content blocks. */
function StorePageSkeleton() {
  return (
    <div className="container page" aria-busy="true">
      <PageLoading />
      <Skeleton height={34} width={240} />
      <div className="stack" style={{ "--gap": "16px", marginTop: 24 }}>
        <Skeleton height={120} />
        <Skeleton height={120} />
        <Skeleton height={120} />
      </div>
    </div>
  );
}

/** Seller / admin portal placeholder while its code loads: dark side menu and grey content cards. */
function PortalSkeleton() {
  return (
    <div className="portal" aria-busy="true">
      <PageLoading />
      <aside className="portal__rail">
        <div className="portal__brand"><Skeleton onDark height={28} width={150} /><Skeleton onDark height={10} width={70} /></div>
        <div className="portal__nav stack" style={{ "--gap": "18px", padding: "0 12px" }}>
          {[120, 90, 104, 96, 84, 110, 100].map((w, i) => <Skeleton key={i} onDark height={14} width={w} />)}
        </div>
      </aside>
      <div className="portal__main">
        <div className="portal__topbar">
          <Skeleton height={14} width={160} />
          <span className="portal__account"><Skeleton height={36} width={36} style={{ borderRadius: "50%" }} /><Skeleton height={14} width={140} /></span>
        </div>
        <div className="portal__content stack" style={{ "--gap": "16px" }}>
          <Skeleton height={34} width={220} />
          <Skeleton height={96} />
          <Skeleton height={260} />
        </div>
      </div>
    </div>
  );
}

export function RequireAuth({ children, role, skeleton = "store" }: { children: ReactNode; role?: Role; skeleton?: "store" | "portal" }) {
  const { user, ready } = useAuth();
  const { pathname, search } = useRouter();
  if (!ready) return skeleton === "portal" ? <PortalSkeleton /> : <StorePageSkeleton />;
  if (!user) return <Redirect to={`/login?next=${encodeURIComponent(pathname + search)}`} />;
  if (role && user.role !== role) {
    if (role === "seller" && user.role === "buyer") return <Redirect to="/sell" />;
    return <Redirect to="/" />;
  }
  return <>{children}</>;
}

export function App() {
  const { pathname } = useRouter();

  if (pathname === "/seller" || pathname.startsWith("/seller/")) {
    return (
      <RequireAuth role="seller" skeleton="portal">
        <Suspense fallback={<PortalSkeleton />}><SellerApp /></Suspense>
      </RequireAuth>
    );
  }
  // The mechanic counter has its own plain screen (and its own sign-in), outside the store layout.
  if (pathname === "/mechanic" || pathname.startsWith("/mechanic/")) {
    return <Suspense fallback={<PageLoading />}><MechanicApp /></Suspense>;
  }
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    return (
      <RequireAuth role="admin" skeleton="portal">
        <Suspense fallback={<PortalSkeleton />}><AdminApp /></Suspense>
      </RequireAuth>
    );
  }

  return (
    <StoreLayout>
      <Routes
        fallback={<NotFound />}
        routes={[
          { path: "/", render: () => <HomePage /> },
          { path: "/search", render: () => <SearchPage /> },
          { path: "/p/:id/:slug", render: (p) => <ProductPage id={Number(p.id)} /> },
          { path: "/p/:id", render: (p) => <ProductPage id={Number(p.id)} /> },
          { path: "/cart", render: () => <CartPage /> },
          { path: "/checkout", render: () => <RequireAuth><CheckoutPage /></RequireAuth> },
          { path: "/orders", render: () => <RequireAuth><OrdersPage /></RequireAuth> },
          { path: "/orders/:id", render: (p) => <RequireAuth><OrderPage id={Number(p.id)} /></RequireAuth> },
          { path: "/orders/:id/pay", render: (p) => <RequireAuth><PaymentPage id={Number(p.id)} /></RequireAuth> },
          { path: "/account", render: () => <RequireAuth><AccountPage /></RequireAuth> },
          { path: "/account/warranty", render: () => <RequireAuth><MyClaimsPage /></RequireAuth> },
          { path: "/account/warranty/:id", render: (p) => <RequireAuth><MyClaimPage id={Number(p.id)} /></RequireAuth> },
          { path: "/notifications", render: () => <RequireAuth><div className="container page"><NotificationsPage /></div></RequireAuth> },
          { path: "/login", render: () => <LoginPage /> },
          { path: "/register", render: () => <RegisterPage /> },
          { path: "/forgot-password", render: () => <ForgotPasswordPage /> },
          { path: "/reset-password", render: () => <ResetPasswordPage /> },
          { path: "/sell", render: () => <SellPage /> },
          { path: "/parts", render: () => <PartsHubPage /> },
          { path: "/parts/:slug", render: (p) => <PartSheetPage key={p.slug} slug={String(p.slug)} /> },
        ]}
      />
    </StoreLayout>
  );
}
