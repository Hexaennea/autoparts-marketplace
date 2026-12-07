import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { IconType } from "react-icons";
import { LuExternalLink, LuLogOut, LuMenu, LuX } from "react-icons/lu";
import { Link, NavLink, useRouter } from "../lib/router";
import { useAuth, useToast } from "../state/app";
import { Logo } from "./StoreLayout";

export interface PortalNavItem { to: string; label: string; icon: IconType; exact?: boolean; badge?: number | undefined }

/** Two letters for the account circle: first and last name initials ("Lakshmi Narayanan" → "LN"). */
function initials(name: string | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0]![0] ?? "") + (parts.length > 1 ? parts[parts.length - 1]![0] ?? "" : "")).toUpperCase();
}

export function PortalLayout({ area, nav, children, banner }: { area: string; nav: PortalNavItem[]; children: ReactNode; banner?: ReactNode }) {
  const { user, logout } = useAuth();
  const { pathname, navigate } = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  // The page the rail marks as current, repeated as the top bar title.
  const current = [...nav].sort((a, b) => b.to.length - a.to.length).find((n) => (n.exact ? pathname === n.to : pathname === n.to || pathname.startsWith(`${n.to}/`)));
  const signOut = async () => { await logout(); toast("You're signed out."); navigate("/"); };

  return (
    <div className={`portal ${open ? "is-open" : ""}`}>
      <a className="skip-link" href="#main">Skip to content</a>
      <aside className="portal__rail carton" aria-label={`${area} navigation`}>
        <div className="portal__brand">
          <Logo inverse />
          <span className="portal__area">{area}</span>
        </div>
        <nav className="portal__nav">
          {nav.map((item) => (
            <NavLink key={item.to} to={item.to} exact={item.exact} className="portal__link">
              <item.icon aria-hidden="true" />
              <span className="grow">{item.label}</span>
              {item.badge ? <span className="portal__badge">{item.badge}</span> : null}
            </NavLink>
          ))}
        </nav>
        <div className="portal__foot">
          <Link to="/" className="portal__link"><LuExternalLink aria-hidden="true" /> View storefront</Link>
        </div>
      </aside>
      <div className="portal__main">
        <header className="portal__topbar">
          <button type="button" className="portal__icon-btn portal__menu" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? <LuX /> : <LuMenu />}
          </button>
          <span className="portal__toplogo"><Logo /></span>
          <div className="portal__crumb">
            <span className="portal__crumb-area">{area}</span>
            {current && <><span aria-hidden="true">/</span><span className="portal__crumb-page">{current.label}</span></>}
          </div>
          <div className="portal__account">
            <span className="portal__avatar" aria-hidden="true">{initials(user?.full_name)}</span>
            <div className="portal__who">
              <div className="portal__user-name">{user?.full_name}</div>
              <div className="portal__user-mail">{user?.email}</div>
            </div>
            <button type="button" className="portal__icon-btn" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}>
              <LuLogOut />
            </button>
          </div>
        </header>
        {banner}
        <main id="main" className="portal__content">{children}</main>
      </div>
      {open && <button type="button" className="portal__scrim" aria-label="Close menu" onClick={() => setOpen(false)} />}
    </div>
  );
}
