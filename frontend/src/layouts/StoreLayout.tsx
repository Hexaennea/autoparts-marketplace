import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import type { IconType } from "react-icons";
import { LuArrowRight, LuBell, LuCar, LuChevronDown, LuChevronLeft, LuChevronRight, LuEllipsis, LuHeart, LuHouse, LuLanguages, LuLayoutGrid, LuLogIn, LuLogOut, LuPackage, LuPhone, LuScanSearch, LuSearch, LuShieldCheck, LuShoppingCart, LuStore, LuTruck, LuUser, LuWrench } from "react-icons/lu";
import { rupees } from "../lib/format";
import { useDebounced, useQuery } from "../lib/query";
import { Link, useRouter } from "../lib/router";
import type { Category, ProductCard } from "../lib/types";
import { useAuth, useCart, useConfig, useVehicle } from "../state/app";
import { useSignOut } from "../ui/exitConfirm";
import { Button, Dialog, PageIconContext, Skeleton } from "../ui/core";
import { CATEGORY_ART, FALLBACK_ART } from "../ui/commerce";
import { useAutoReveal, useCountBump, usePageFade, useSlidingIndicator } from "../ui/motion";
import { LanguageSwitch, useLanguageDialog } from "../ui/language";
import logoOnLight from "../assets/brand/partzit-logo.svg";
import logoOnDark from "../assets/brand/partzit-logo-on-dark.svg";
import logoFullOnLight from "../assets/brand/partzit-logo-full.svg";
import logoFullOnDark from "../assets/brand/partzit-logo-full-on-dark.svg";
import { MyCarDialog } from "../ui/vehicle";
import { NotificationBell } from "../ui/notifications";
import { StoreOfferPopup } from "../ui/offer";

/**
 * The Partzit logo. It sits on the navy header, the footer and the portal side bar by default;
 * pass `onLight` where the background is white, and `full` to include the "Auto Parts Marketplace"
 * line underneath. (`inverse` is kept so older call sites still compile; it changes nothing.)
 */
export function Logo({ onLight, full }: { inverse?: boolean; onLight?: boolean; full?: boolean }) {
  const { app_name } = useConfig();
  const src = full ? (onLight ? logoFullOnLight : logoFullOnDark) : onLight ? logoOnLight : logoOnDark;
  return (
    <Link to="/" className={`logo${full ? " logo--full" : ""}`} aria-label={`${app_name} home`}>
      <img className="logo__img" src={src} alt={app_name} width={full ? 1226 : 1222} height={full ? 335 : 298} decoding="async" />
    </Link>
  );
}

interface Suggest {
  products: ProductCard[];
  categories: { slug: string; name: string; count: number }[];
  part_number: { query: string; matches: number } | null;
}

function SearchBox() {
  const { navigate, pathname, search } = useRouter();
  const { vehicle } = useVehicle();
  const initial = pathname === "/search" ? new URLSearchParams(search).get("q") ?? "" : "";
  const [text, setText] = useState(initial);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const box = useRef<HTMLFormElement>(null);
  const debounced = useDebounced(text.trim(), 200);
  const suggest = useQuery<Suggest>(open && debounced.length >= 2 ? "/api/search/suggest" : null, { q: debounced, vehicle: vehicle?.variant.id }, { keepPrevious: true });

  useEffect(() => setText(initial), [initial]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const options: { key: string; label: ReactNode; to: string }[] = [];
  const data = suggest.data;
  if (data?.part_number) options.push({ key: "pn", to: `/search?q=${encodeURIComponent(data.part_number.query)}`, label: <><span className="pn__tag">PART NO.</span> <strong>{data.part_number.query}</strong> <span className="muted">— {data.part_number.matches} listing{data.part_number.matches === 1 ? "" : "s"}</span></> });
  data?.categories.forEach((c) => options.push({ key: `c${c.slug}`, to: `/search?category=${c.slug}${debounced ? `&q=${encodeURIComponent(debounced)}` : ""}`, label: <>{debounced} <span className="muted">in</span> <strong>{c.name}</strong></> }));
  data?.products.slice(0, 5).forEach((p) => options.push({ key: `p${p.id}`, to: `/p/${p.id}/${p.slug}`, label: <span className="suggest__product"><img src={p.image ?? ""} alt="" /><span className="grow"><span className="clamp-2">{p.title}</span><span className="small muted">{p.brand} · {p.part_number}</span></span><span className="strong">{rupees(p.price_paise)}</span></span> }));

  const go = (to: string) => { setOpen(false); setActive(-1); navigate(to); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(options.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(-1, a - 1)); }
    else if (e.key === "Escape") setOpen(false);
    else if (e.key === "Enter" && active >= 0 && options[active]) { e.preventDefault(); go(options[active].to); }
  };

  return (
    <form ref={box} role="search" className="search" onSubmit={(e) => { e.preventDefault(); go(`/search?q=${encodeURIComponent(text.trim())}`); }}>
      <input
        className="search__input"
        type="search"
        value={text}
        placeholder="Part name or number — e.g. brake pads, 16510M68K00"
        aria-label="Search parts"
        role="combobox"
        aria-expanded={open && options.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        maxLength={120}
        onChange={(e) => { setText(e.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
      />
      <button type="submit" className="search__go" aria-label="Search" title="Search"><LuSearch aria-hidden="true" /></button>
      {open && options.length > 0 && (
        <ul className="suggest" id={listId} role="listbox">
          {options.map((o, i) => (
            <li key={o.key} id={`${listId}-${i}`} role="option" aria-selected={i === active} className={i === active ? "is-active" : ""} onMouseDown={(e) => { e.preventDefault(); go(o.to); }}>
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}

function AccountMenu() {
  const { user } = useAuth();
  const exit = useSignOut(); // asks "Are you sure you want to exit?" first
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, []);
  if (!user) {
    // Signed out: hovering (or keyboard-focusing) "Sign in" opens a small sign-in card, as on
    // large marketplaces. On touch screens the link simply goes to the sign-in page.
    const here = typeof window === "undefined" ? "/" : window.location.pathname + window.location.search;
    const login = (to = here) => `/login${to && to !== "/" && !to.startsWith("/login") && !to.startsWith("/register") ? `?next=${encodeURIComponent(to)}` : ""}`;
    return (
      <div className="menu signin-pop">
        <Link to={login()} className="hdr-action" aria-describedby="signin-pop">
          <LuUser aria-hidden="true" />
          <span className="hdr-action__text"><span className="hdr-action__small">Hello</span><span className="nowrap">Sign in <LuChevronDown aria-hidden="true" size={14} /></span></span>
        </Link>
        <div className="menu__pop signin-pop__card" id="signin-pop">
          <div className="signin-pop__head">
            <Button to={login()} variant="primary" block>Sign in</Button>
            <p className="small">New customer? <Link to="/register">Create an account</Link></p>
          </div>
          <Link to={login("/orders")} className="menu__item"><LuPackage aria-hidden="true" /> Your orders</Link>
          <Link to={login("/account?tab=wishlist")} className="menu__item"><LuHeart aria-hidden="true" /> Wishlist</Link>
          <Link to={login("/account?tab=garage")} className="menu__item"><LuCar aria-hidden="true" /> My garage</Link>
          <Link to="/sell" className="menu__item"><LuStore aria-hidden="true" /> Sell on Partzit</Link>
        </div>
      </div>
    );
  }
  const signOut = () => {
    setOpen(false);
    exit.ask();
  };
  return (
    <div className="menu" ref={ref}>
      <button type="button" className="hdr-action" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
        <LuUser aria-hidden="true" />
        <span className="hdr-action__text"><span className="hdr-action__small">Hello, {user.full_name.split(" ")[0]}</span><span className="nowrap">Account <LuChevronDown aria-hidden="true" size={14} /></span></span>
      </button>
      {open && (
        <div className="menu__pop" role="menu">
          <Link to="/orders" className="menu__item" onClick={() => setOpen(false)}><LuPackage aria-hidden="true" /> Orders</Link>
          <Link to="/account" className="menu__item" onClick={() => setOpen(false)}><LuUser aria-hidden="true" /> Account &amp; garage</Link>
          {user.mechanic && <Link to="/mechanic" className="menu__item" onClick={() => setOpen(false)}><LuWrench aria-hidden="true" /> Mechanic counter</Link>}
          {user.role === "seller" && <Link to="/seller" className="menu__item" onClick={() => setOpen(false)}><LuStore aria-hidden="true" /> Seller portal</Link>}
          {user.role === "admin" && <Link to="/admin" className="menu__item" onClick={() => setOpen(false)}><LuShieldCheck aria-hidden="true" /> Admin portal</Link>}
          <button type="button" className="menu__item" role="menuitem" onClick={signOut}><LuLogOut aria-hidden="true" /> Sign out</button>
        </div>
      )}
      {exit.dialog}
    </div>
  );
}

// Customer support phone shown in the top strip. Empty = not shown (fill in the real number).
const SUPPORT_PHONE: string = "";

function TopStrip() {
  const { return_window_days: days = 7 } = useConfig();
  return (
    <div className="topstrip">
      <div className="container topstrip__row">
        <span className="topstrip__promise">Genuine and branded car parts · GST invoice on every order · {days}-day returns on wrong-fit parts</span>
        <div className="topstrip__links">
          {SUPPORT_PHONE && (
            <a href={`tel:${SUPPORT_PHONE.replace(/\s+/g, "")}`} className="topstrip__phone"><LuPhone aria-hidden="true" /> {SUPPORT_PHONE}</a>
          )}
          <Link to="/orders" className="topstrip__track"><LuTruck aria-hidden="true" />Track order</Link>
          <LanguageSwitch />
        </div>
      </div>
    </div>
  );
}

/**
 * Phone-only bottom menu (hidden above 768px by CSS): four main places plus "More", which opens
 * a sheet with everything else. Categories opens a sheet listing the part categories.
 */
function BottomNav({ categories, onCar }: { categories: Category[] | undefined; onCar: () => void }) {
  const { pathname, search } = useRouter();
  const { user } = useAuth();
  const { count } = useCart();
  const { vehicle } = useVehicle();
  const exit = useSignOut(); // asks "Are you sure you want to exit?" first
  const bump = useCountBump<HTMLSpanElement>(count);
  const language = useLanguageDialog();
  const [sheet, setSheet] = useState<"categories" | "more" | null>(null);
  const close = () => setSheet(null);
  // Close any open sheet when the page changes.
  useEffect(() => setSheet(null), [pathname, search]);

  const here = pathname + search;
  const login = (to = here) => `/login${to && to !== "/" && !to.startsWith("/login") && !to.startsWith("/register") ? `?next=${encodeURIComponent(to)}` : ""}`;
  const at = (path: string) => (path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`));
  const signOut = () => {
    close();
    exit.ask();
  };
  const tab = (active: boolean) => `bnav__item${active ? " is-active" : ""}`;
  // A soft pill behind the chosen icon slides across when another one is chosen.
  const bnav = useSlidingIndicator<HTMLElement>(`${pathname}|${sheet ?? ""}`, { selector: ":scope > .bnav__item.is-active", className: "bnav__ind" });

  return (
    <>
      <nav className="bnav" aria-label="Main menu" ref={bnav}>
        <Link to="/" className={tab(at("/") && !sheet)} aria-current={at("/") ? "page" : undefined}>
          <LuHouse aria-hidden="true" /><span>Home</span>
        </Link>
        <button type="button" className={tab(sheet === "categories" || (pathname === "/search" && !sheet))} aria-haspopup="dialog" onClick={() => setSheet("categories")}>
          <LuLayoutGrid aria-hidden="true" /><span>Categories</span>
        </button>
        <Link to={user ? "/orders" : login("/orders")} className={tab(at("/orders") && !sheet)} aria-current={at("/orders") ? "page" : undefined}>
          <LuPackage aria-hidden="true" /><span>Orders</span>
        </Link>
        <Link to="/cart" className={tab(at("/cart") && !sheet)} aria-current={at("/cart") ? "page" : undefined} aria-label={`Cart, ${count} item${count === 1 ? "" : "s"}`}>
          <span className="bnav__icon">
            <LuShoppingCart aria-hidden="true" />
            {count > 0 && <span className="bnav__count" ref={bump}>{count > 99 ? "99+" : count}</span>}
          </span>
          <span>Cart</span>
        </Link>
        <button type="button" className={tab(sheet === "more")} aria-haspopup="dialog" onClick={() => setSheet("more")}>
          <LuEllipsis aria-hidden="true" /><span>More</span>
        </button>
      </nav>

      <Dialog open={sheet === "categories"} onClose={close} title="Categories" drawer>
        <div className="sheet-list">
          <Link to="/search" className="sheet-list__item">All parts<LuChevronRight aria-hidden="true" /></Link>
          {!categories && [70, 55, 62, 80, 66].map((w, i) => <div key={i} className="sheet-list__item"><Skeleton height={14} width={`${w}%`} /></div>)}
          {categories?.map((c) => (
            <Link key={c.id} to={`/search?category=${c.slug}`} className="sheet-list__item">{c.name}<LuChevronRight aria-hidden="true" /></Link>
          ))}
        </div>
      </Dialog>

      <Dialog open={sheet === "more"} onClose={close} title={user ? `Hello, ${user.full_name.split(" ")[0]}` : "More"} drawer>
        {!user && (
          <div className="sheet-signin">
            <Button to={login()} variant="primary" block icon={LuLogIn}>Sign in</Button>
            <p className="small muted">New customer? <Link to="/register">Create an account</Link></p>
          </div>
        )}
        <div className="sheet-list">
          <button type="button" className="sheet-list__item" onClick={() => { close(); onCar(); }}>
            <span className="sheet-list__label"><LuCar aria-hidden="true" />{vehicle ? `My car: ${vehicle.variant.model} · ${vehicle.year}` : "Select your car"}</span><LuChevronRight aria-hidden="true" />
          </button>
          <Link to="/parts" className="sheet-list__item"><span className="sheet-list__label"><LuScanSearch aria-hidden="true" />Find the part on your car</span><LuChevronRight aria-hidden="true" /></Link>
          <Link to={user ? "/account" : login("/account")} className="sheet-list__item"><span className="sheet-list__label"><LuUser aria-hidden="true" />Account &amp; garage</span><LuChevronRight aria-hidden="true" /></Link>
          <Link to={user ? "/account?tab=wishlist" : login("/account?tab=wishlist")} className="sheet-list__item"><span className="sheet-list__label"><LuHeart aria-hidden="true" />Wishlist</span><LuChevronRight aria-hidden="true" /></Link>
          {user && <Link to="/notifications" className="sheet-list__item"><span className="sheet-list__label"><LuBell aria-hidden="true" />Notifications</span><LuChevronRight aria-hidden="true" /></Link>}
          <Link to="/sell" className="sheet-list__item"><span className="sheet-list__label"><LuStore aria-hidden="true" />Sell on Partzit</span><LuChevronRight aria-hidden="true" /></Link>
          <button type="button" className="sheet-list__item" onClick={() => { close(); language.ask(); }}>
            <span className="sheet-list__label"><LuLanguages aria-hidden="true" />Language<span className="sheet-list__value" translate="no">{language.current?.native}</span></span><LuChevronRight aria-hidden="true" />
          </button>
          {user?.mechanic && <Link to="/mechanic" className="sheet-list__item"><span className="sheet-list__label"><LuWrench aria-hidden="true" />Mechanic counter</span><LuChevronRight aria-hidden="true" /></Link>}
          {user?.role === "seller" && <Link to="/seller" className="sheet-list__item"><span className="sheet-list__label"><LuStore aria-hidden="true" />Seller portal</span><LuChevronRight aria-hidden="true" /></Link>}
          {user?.role === "admin" && <Link to="/admin" className="sheet-list__item"><span className="sheet-list__label"><LuShieldCheck aria-hidden="true" />Admin portal</span><LuChevronRight aria-hidden="true" /></Link>}
          {SUPPORT_PHONE && <a href={`tel:${SUPPORT_PHONE.replace(/\s+/g, "")}`} className="sheet-list__item"><span className="sheet-list__label"><LuPhone aria-hidden="true" />Call support · {SUPPORT_PHONE}</span><LuChevronRight aria-hidden="true" /></a>}
          {user && <button type="button" className="sheet-list__item" onClick={signOut}><span className="sheet-list__label"><LuLogOut aria-hidden="true" />Sign out</span></button>}
        </div>
      </Dialog>
      {exit.dialog}
      {language.dialog}
    </>
  );
}

/**
 * The category bar under the header. "All categories" opens a panel with every group on the left
 * and the chosen group's part types on the right; the bar itself lists the groups and scrolls
 * sideways when they don't all fit.
 */
function CategoryNav({ categories, active, sellActive, findActive }: { categories: Category[] | undefined; active: string | null; sellActive: boolean; findActive: boolean }) {
  const { pathname, search } = useRouter();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const wrap = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  // Close on page change, on a click outside and on Esc (focus returns to the button).
  useEffect(() => setOpen(false), [pathname, search]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); toggle.current?.focus(); } };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", esc); };
  }, [open]);
  const current = categories?.find((c) => c.slug === (picked ?? active)) ?? categories?.[0];

  // The group row scrolls sideways. Arrows appear on whichever side has more groups hidden,
  // and the group being browsed is scrolled into the middle so it is never cut off at the edge.
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => setMore({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { el.removeEventListener("scroll", measure); ro.disconnect(); };
  }, [categories]);
  useEffect(() => {
    const el = row.current;
    const on = el?.querySelector<HTMLElement>(".catnav__link.is-active");
    if (!el || !on) return;
    // Instant, and once more after fonts settle, so a late layout change can't leave it half way.
    const centre = () => el.scrollTo({ left: Math.max(0, on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2) });
    centre();
    const id = requestAnimationFrame(centre);
    void document.fonts?.ready.then(centre);
    return () => cancelAnimationFrame(id);
  }, [active, categories]);
  // The bar under the category being browsed slides along the row to the next one.
  useSlidingIndicator<HTMLDivElement>(active ?? "", { selector: ":scope > .catnav__link.is-active", className: "catnav__ind", signature: String(categories?.length ?? 0), ref: row });
  const nudge = (dir: 1 | -1) => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.7, behavior: "smooth" });

  return (
    <nav className="catnav" aria-label="Categories" ref={wrap}>
      <div className="container catnav__bar">
        <button ref={toggle} type="button" className={`catnav__all${open ? " is-open" : ""}`} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
          <LuLayoutGrid aria-hidden="true" /><span>All categories</span><LuChevronDown aria-hidden="true" className="catnav__chev" />
        </button>
        <Link to="/parts" className={`catnav__link catnav__find${findActive ? " is-active" : ""}`} aria-current={findActive ? "page" : undefined}><LuCar aria-hidden="true" />Find by car</Link>
        <div className={`catnav__scroller${more.left ? " has-left" : ""}${more.right ? " has-right" : ""}`}>
        {more.left && <button type="button" className="catnav__arrow catnav__arrow--left" aria-label="Show earlier categories" onClick={() => nudge(-1)}><LuChevronLeft aria-hidden="true" /></button>}
        <div className="catnav__row" ref={row}>
          {!categories && [72, 56, 64, 140, 150, 82, 66, 60, 110, 92].map((w, i) => <Skeleton key={i} width={w} height={12} style={{ flex: "none" }} />)}
          {categories?.map((c) => {
            const on = c.slug === active;
            return (
              <Link key={c.id} to={`/search?category=${c.slug}`} className={`catnav__link${on ? " is-active" : ""}`} aria-current={on ? "page" : undefined} data-label={c.name}>{c.name}</Link>
            );
          })}
        </div>
        {more.right && <button type="button" className="catnav__arrow catnav__arrow--right" aria-label="Show more categories" onClick={() => nudge(1)}><LuChevronRight aria-hidden="true" /></button>}
        </div>
        <Link to="/sell" className={`catnav__link catnav__sell${sellActive ? " is-active" : ""}`} aria-current={sellActive ? "page" : undefined} data-label="Sell on Partzit">Sell on Partzit</Link>
      </div>
      {open && categories && current && (
        <div className="catmenu" id={panelId}>
          <div className="container catmenu__inner">
            <ul className="catmenu__groups" aria-label="Part groups">
              {categories.map((c) => (
                <li key={c.id} onMouseEnter={() => setPicked(c.slug)} onFocus={() => setPicked(c.slug)}>
                  <Link to={`/search?category=${c.slug}`} className={`catmenu__group${c.id === current.id ? " is-current" : ""}`}>
                    <span>{c.name}</span><LuChevronRight aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
            <div className="catmenu__pane" key={current.id}>
              <div className="catmenu__head">
                <h2>{current.name}</h2>
                <Link to={`/search?category=${current.slug}`} className="catmenu__all">See everything in {current.name} <LuArrowRight aria-hidden="true" /></Link>
              </div>
              <div className="catmenu__body">
                <ul className="catmenu__types">
                  {current.children.map((ch) => (
                    <li key={ch.id}><Link to={`/search?category=${ch.slug}`}>{ch.name}</Link></li>
                  ))}
                </ul>
                <img className="catmenu__art" src={current.image ?? CATEGORY_ART[current.slug] ?? FALLBACK_ART} alt="" width={200} height={200} />
              </div>
            </div>
          </div>
        </div>
      )}
    </nav>
  );
}

/** Header tile icon for the shopper's own pages (the store pages with a page title). */
const PAGE_ICONS: [string, IconType][] = [["/orders", LuPackage], ["/account", LuUser], ["/notifications", LuBell], ["/cart", LuShoppingCart]];

export function StoreLayout({ children }: { children: ReactNode }) {
  const { vehicle } = useVehicle();
  const { count } = useCart();
  const [carOpen, setCarOpen] = useState(false);
  const categories = useQuery<Category[]>("/api/categories");
  const { pathname, search } = useRouter();
  const { app_name, return_window_days: returnDays = 7 } = useConfig();
  const bump = useCountBump<HTMLSpanElement>(count);
  const main = usePageFade<HTMLElement>(pathname);
  // Cards and product tiles fade up as they scroll into view, on every page.
  useAutoReveal(main, ".pgrid:not([aria-busy]) > .pcard, .card:not(.card .card)");
  // The category being browsed, so the menu can mark it as selected (distinct from hover).
  const activeCategory = pathname === "/search" ? new URLSearchParams(search).get("category") : null;

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <TopStrip />
      <header className="hdr">
        <div className="container hdr__row">
          <Logo full onLight />
          <SearchBox />
          <div className="hdr__actions">
            <button type="button" className={`plate ${vehicle ? "" : "plate--empty"}`} onClick={() => setCarOpen(true)} aria-label={vehicle ? `My car: ${vehicle.variant.label} ${vehicle.year}. Change` : "Select your car"}>
              <LuCar aria-hidden="true" />
              <span>{vehicle ? `${vehicle.variant.model} ${vehicle.variant.name.split(" ")[0]} · ${vehicle.year}` : <>My car<span className="plate__long"> — select</span></>}</span>
            </button>
            <NotificationBell />
            <AccountMenu />
            <Link to="/cart" className="hdr-action hdr-cart" aria-label={`Cart, ${count} item${count === 1 ? "" : "s"}`}>
              <LuShoppingCart aria-hidden="true" />
              {count > 0 && <span className="hdr-cart__count" ref={bump}>{count > 99 ? "99+" : count}</span>}
              <span className="hdr-action__text">Cart</span>
            </Link>
          </div>
        </div>
        <CategoryNav categories={categories.data} active={activeCategory} sellActive={pathname === "/sell"} findActive={pathname.startsWith("/parts")} />
      </header>
      <MyCarDialog open={carOpen} onClose={() => setCarOpen(false)} />
      <StoreOfferPopup />
      <main id="main" className="store-main" ref={main}><PageIconContext.Provider value={PAGE_ICONS.find(([p]) => pathname === p || pathname.startsWith(`${p}/`))?.[1] ?? null}>{children}</PageIconContext.Provider></main>
      <BottomNav categories={categories.data} onCar={() => setCarOpen(true)} />
      <footer className="ftr carton">
        <div className="container ftr__grid">
          <div className="ftr__brand">
            <Logo full />
            <p>Car parts matched to your exact variant, from verified Indian sellers. GST invoice on every order.</p>
          </div>
          <nav aria-label="Shop">
            <div className="micro">Shop</div>
            <Link to="/search?category=brakes">Brakes</Link>
            <Link to="/search?category=filters">Filters</Link>
            <Link to="/search?category=oils-fluids">Oils &amp; fluids</Link>
            <Link to="/parts">Find by car</Link>
            <Link to="/orders">Track an order</Link>
          </nav>
          <nav aria-label="Sell">
            <div className="micro">Sell</div>
            <Link to="/sell">Become a seller</Link>
            <Link to="/seller">Seller portal</Link>
            <Link to="/mechanic">Mechanic sign in</Link>
          </nav>
          <div>
            <div className="micro">Buying with confidence</div>
            <p>Pay on delivery or online · {returnDays}-day returns on wrong-fit parts · Prices include GST</p>
          </div>
        </div>
        <div className="container ftr__base">© {new Date().getFullYear()} {app_name}. All brand names belong to their owners.</div>
      </footer>
    </>
  );
}
