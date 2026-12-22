import { useCallback, useEffect, useRef, useState } from "react";
import { PageIconContext, PortalCrumbContext } from "../ui/core";
import type { ReactNode } from "react";
import type { IconType } from "react-icons";
import { LuExternalLink, LuLogOut, LuMenu, LuWrench, LuX } from "react-icons/lu";
import { Link, NavLink, useRouter } from "../lib/router";
import { useAuth } from "../state/app";
import { useSignOut } from "../ui/exitConfirm";
import { useAutoReveal, usePageFade, useSlidingIndicator, useSwipeDismiss } from "../ui/motion";
import { LanguageSwitch } from "../ui/language";
import { Logo } from "./StoreLayout";

export interface PortalNavItem { to: string; label: string; icon: IconType; exact?: boolean; badge?: number | undefined }

/** Two letters for the account circle: first and last name initials ("Lakshmi Narayanan" → "LN"). */
function initials(name: string | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0]![0] ?? "") + (parts.length > 1 ? parts[parts.length - 1]![0] ?? "" : "")).toUpperCase();
}

export function PortalLayout({ area, nav, children, banner }: { area: string; nav: PortalNavItem[]; children: ReactNode; banner?: ReactNode }) {
  const { user } = useAuth();
  const { pathname } = useRouter();
  const signOut = useSignOut(); // asks "Are you sure you want to exit?" first
  const [open, setOpen] = useState(false);
  const main = usePageFade<HTMLElement>(pathname);
  // Cards and product tiles fade up as they scroll into view, on every page.
  useAutoReveal(main, ".kpi, .card:not(.card .card)");
  useEffect(() => setOpen(false), [pathname]);
  // On small screens the menu slides in from the left; a finger can swipe it back out, and the
  // shade behind it lightens as it goes.
  const rail = useRef<HTMLElement>(null);
  const scrim = useRef<HTMLButtonElement>(null);
  const shade = useCallback((amount: number | null) => {
    const s = scrim.current;
    if (!s) return;
    s.style.transition = amount === null ? "" : "none";
    s.style.opacity = amount === null ? "" : String(amount);
  }, []);
  // The highlight behind the current menu item slides to the new one when the page changes.
  const navRef = useSlidingIndicator<HTMLElement>(pathname, { selector: ":scope > .portal__link.is-active", className: "nav-pill" });
  useSwipeDismiss(rail, { enabled: open, side: "left", onDismiss: () => setOpen(false), onProgress: shade });
  // The page the rail marks as current, repeated as the top bar title.
  const [detail, setDetail] = useState<string | null>(null);
  const current = [...nav].sort((a, b) => b.to.length - a.to.length).find((n) => (n.exact ? pathname === n.to : pathname === n.to || pathname.startsWith(`${n.to}/`)));

  return (
    <div className={`portal ${open ? "is-open" : ""}`}>
      <a className="skip-link" href="#main">Skip to content</a>
      <aside ref={rail} className="portal__rail carton" aria-label={`${area} navigation`}>
        <div className="portal__brand">
          <Logo />
          <span className="portal__area">{area}</span>
        </div>
        <nav ref={navRef} className="portal__nav">
          {nav.map((item) => (
            <NavLink key={item.to} to={item.to} exact={item.exact} className="portal__link">
              <item.icon aria-hidden="true" />
              <span className="grow">{item.label}</span>
              {item.badge ? <span className="portal__badge">{item.badge}</span> : null}
            </NavLink>
          ))}
        </nav>
        <div className="portal__foot">
          {area !== "Admin" && user?.mechanic && <Link to="/mechanic" className="portal__link"><LuWrench aria-hidden="true" /> Mechanic counter</Link>}
          <Link to="/" className="portal__link"><LuExternalLink aria-hidden="true" /> View storefront</Link>
        </div>
      </aside>
      <div className="portal__main">
        <header className="portal__topbar">
          <button type="button" className="portal__icon-btn portal__menu" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? <LuX /> : <LuMenu />}
          </button>
          <span className="portal__toplogo"><Logo onLight /></span>
          <nav className="portal__crumb" aria-label="Breadcrumb">
            <ol>
              <li>{nav[0] && pathname !== nav[0].to ? <Link to={nav[0].to} className="portal__crumb-link">{area}</Link> : <span className="portal__crumb-area">{area}</span>}</li>
              {current && current !== nav[0] && (
                <li>{detail || pathname !== current.to ? <Link to={current.to} className="portal__crumb-link">{current.label}</Link> : <span className="portal__crumb-page" aria-current="page">{current.label}</span>}</li>
              )}
              {detail && <li><span className="portal__crumb-page" aria-current="page">{detail}</span></li>}
            </ol>
          </nav>
          <div className="portal__account">
            {area !== "Admin" && <LanguageSwitch light />}
            <span className="portal__avatar" aria-hidden="true">{initials(user?.full_name)}</span>
            <div className="portal__who">
              <div className="portal__user-name">{user?.full_name}</div>
              <div className="portal__user-mail">{user?.email}</div>
            </div>
            <button type="button" className="portal__icon-btn" aria-label="Sign out" title="Sign out" onClick={signOut.ask}>
              <LuLogOut />
            </button>
          </div>
        </header>
        {banner}
        <main id="main" className="portal__content" ref={main}><PortalCrumbContext.Provider value={setDetail}><PageIconContext.Provider value={current?.icon ?? null}>{children}</PageIconContext.Provider></PortalCrumbContext.Provider></main>
      </div>
      {/* Always in the page so it can fade out as well as in; out of reach while the menu is shut. */}
      <button ref={scrim} type="button" className="portal__scrim" aria-label="Close menu" aria-hidden={!open} tabIndex={open ? 0 : -1} onClick={() => setOpen(false)} />
      {signOut.dialog}
    </div>
  );
}
