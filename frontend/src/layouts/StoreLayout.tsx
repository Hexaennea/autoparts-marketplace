import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { LuBell, LuCar, LuChevronDown, LuChevronRight, LuEllipsis, LuHeart, LuHouse, LuLayoutGrid, LuLogIn, LuLogOut, LuPackage, LuPhone, LuSearch, LuShieldCheck, LuShoppingCart, LuStore, LuUser } from "react-icons/lu";
import { rupees } from "../lib/format";
import { useDebounced, useQuery } from "../lib/query";
import { Link, useRouter } from "../lib/router";
import type { Category, ProductCard } from "../lib/types";
import { useAuth, useCart, useConfig, useToast, useVehicle } from "../state/app";
import { Button, Dialog, Skeleton } from "../ui/core";
import { MyCarDialog } from "../ui/vehicle";
import { NotificationBell } from "../ui/notifications";

export function Logo({ inverse }: { inverse?: boolean }) {
  const { app_name } = useConfig();
  return (
    <Link to="/" className={`logo ${inverse ? "logo--inverse" : ""}`} aria-label={`${app_name} home`}>
      <svg className="logo__mark" viewBox="0 0 32 32" aria-hidden="true">
        <rect x="0.5" y="0.5" width="31" height="31" rx="4" fill="none" stroke="currentColor" strokeOpacity="0.55" />
        <g fill="currentColor"><rect x="8" y="8" width="2" height="16" /><rect x="12" y="8" width="1" height="16" /><rect x="15" y="8" width="3" height="16" /><rect x="20" y="8" width="1" height="16" /><rect x="23" y="8" width="1.5" height="16" /></g>
      </svg>
      <span className="logo__word">{app_name}</span>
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
  const suggest = useQuery<Suggest>(open && debounced.length >= 2 ? "/api/search/suggest" : null, { q: debounced, vehicle: vehicle?.variant.id });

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
  const { user, logout } = useAuth();
  const toast = useToast();
  const { navigate } = useRouter();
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
          <Link to="/sell" className="menu__item"><LuStore aria-hidden="true" /> Sell on PartPilot</Link>
        </div>
      </div>
    );
  }
  const signOut = async () => {
    setOpen(false);
    await logout();
    toast("You're signed out.");
    navigate("/");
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
          {user.role === "seller" && <Link to="/seller" className="menu__item" onClick={() => setOpen(false)}><LuStore aria-hidden="true" /> Seller portal</Link>}
          {user.role === "admin" && <Link to="/admin" className="menu__item" onClick={() => setOpen(false)}><LuShieldCheck aria-hidden="true" /> Admin portal</Link>}
          <button type="button" className="menu__item" role="menuitem" onClick={signOut}><LuLogOut aria-hidden="true" /> Sign out</button>
        </div>
      )}
    </div>
  );
}

// Customer support phone shown in the top strip. Empty = not shown (fill in the real number).
const SUPPORT_PHONE: string = "";

function TopStrip() {
  return (
    <div className="topstrip">
      <div className="container topstrip__row">
        <span className="topstrip__promise">Genuine and branded car parts · GST invoice on every order · 7-day returns on wrong-fit parts</span>
        <div className="topstrip__links">
          {SUPPORT_PHONE && (
            <a href={`tel:${SUPPORT_PHONE.replace(/\s+/g, "")}`} className="topstrip__phone"><LuPhone aria-hidden="true" /> {SUPPORT_PHONE}</a>
          )}
          <Link to="/orders">Track order</Link>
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
  const { user, logout } = useAuth();
  const { count } = useCart();
  const { vehicle } = useVehicle();
  const toast = useToast();
  const { navigate } = useRouter();
  const [sheet, setSheet] = useState<"categories" | "more" | null>(null);
  const close = () => setSheet(null);
  // Close any open sheet when the page changes.
  useEffect(() => setSheet(null), [pathname, search]);

  const here = pathname + search;
  const login = (to = here) => `/login${to && to !== "/" && !to.startsWith("/login") && !to.startsWith("/register") ? `?next=${encodeURIComponent(to)}` : ""}`;
  const at = (path: string) => (path === "/" ? pathname === "/" : pathname === path || pathname.startsWith(`${path}/`));
  const signOut = async () => {
    close();
    await logout();
    toast("You're signed out.");
    navigate("/");
  };
  const tab = (active: boolean) => `bnav__item${active ? " is-active" : ""}`;

  return (
    <>
      <nav className="bnav" aria-label="Main menu">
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
            {count > 0 && <span className="bnav__count">{count > 99 ? "99+" : count}</span>}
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
          <Link to={user ? "/account" : login("/account")} className="sheet-list__item"><span className="sheet-list__label"><LuUser aria-hidden="true" />Account &amp; garage</span><LuChevronRight aria-hidden="true" /></Link>
          <Link to={user ? "/account?tab=wishlist" : login("/account?tab=wishlist")} className="sheet-list__item"><span className="sheet-list__label"><LuHeart aria-hidden="true" />Wishlist</span><LuChevronRight aria-hidden="true" /></Link>
          {user && <Link to="/notifications" className="sheet-list__item"><span className="sheet-list__label"><LuBell aria-hidden="true" />Notifications</span><LuChevronRight aria-hidden="true" /></Link>}
          <Link to="/sell" className="sheet-list__item"><span className="sheet-list__label"><LuStore aria-hidden="true" />Sell on PartPilot</span><LuChevronRight aria-hidden="true" /></Link>
          {user?.role === "seller" && <Link to="/seller" className="sheet-list__item"><span className="sheet-list__label"><LuStore aria-hidden="true" />Seller portal</span><LuChevronRight aria-hidden="true" /></Link>}
          {user?.role === "admin" && <Link to="/admin" className="sheet-list__item"><span className="sheet-list__label"><LuShieldCheck aria-hidden="true" />Admin portal</span><LuChevronRight aria-hidden="true" /></Link>}
          {SUPPORT_PHONE && <a href={`tel:${SUPPORT_PHONE.replace(/\s+/g, "")}`} className="sheet-list__item"><span className="sheet-list__label"><LuPhone aria-hidden="true" />Call support · {SUPPORT_PHONE}</span><LuChevronRight aria-hidden="true" /></a>}
          {user && <button type="button" className="sheet-list__item" onClick={() => void signOut()}><span className="sheet-list__label"><LuLogOut aria-hidden="true" />Sign out</span></button>}
        </div>
      </Dialog>
    </>
  );
}

export function StoreLayout({ children }: { children: ReactNode }) {
  const { vehicle } = useVehicle();
  const { count } = useCart();
  const [carOpen, setCarOpen] = useState(false);
  const categories = useQuery<Category[]>("/api/categories");
  const { pathname, search } = useRouter();
  // The category being browsed, so the menu can mark it as selected (distinct from hover).
  const activeCategory = pathname === "/search" ? new URLSearchParams(search).get("category") : null;

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <TopStrip />
      <header className="hdr">
        <div className="container hdr__row">
          <Logo />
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
              {count > 0 && <span className="hdr-cart__count">{count > 99 ? "99+" : count}</span>}
              <span className="hdr-action__text">Cart</span>
            </Link>
          </div>
        </div>
        <nav className="catnav" aria-label="Categories">
          <div className="container catnav__row">
            {!categories.data && [72, 56, 64, 140, 150, 82, 66, 60, 110, 92].map((w, i) => <Skeleton key={i} onDark width={w} height={12} style={{ flex: "none" }} />)}
            {categories.data?.map((c) => {
              const active = c.slug === activeCategory;
              return (
                <Link key={c.id} to={`/search?category=${c.slug}`} className={`catnav__link${active ? " is-active" : ""}`} aria-current={active ? "page" : undefined} data-label={c.name}>{c.name}</Link>
              );
            })}
            <Link to="/sell" className={`catnav__link catnav__sell${pathname === "/sell" ? " is-active" : ""}`} aria-current={pathname === "/sell" ? "page" : undefined} data-label="Sell on PartPilot">Sell on PartPilot</Link>
          </div>
        </nav>
      </header>
      <MyCarDialog open={carOpen} onClose={() => setCarOpen(false)} />
      <main id="main" className="store-main">{children}</main>
      <BottomNav categories={categories.data} onCar={() => setCarOpen(true)} />
      <footer className="ftr carton">
        <div className="container ftr__grid">
          <div className="ftr__brand">
            <Logo inverse />
            <p>Car parts matched to your exact variant, from verified Indian sellers. GST invoice on every order.</p>
          </div>
          <nav aria-label="Shop">
            <div className="micro">Shop</div>
            <Link to="/search?category=brakes">Brakes</Link>
            <Link to="/search?category=filters">Filters</Link>
            <Link to="/search?category=oils-fluids">Oils &amp; fluids</Link>
            <Link to="/orders">Track an order</Link>
          </nav>
          <nav aria-label="Sell">
            <div className="micro">Sell</div>
            <Link to="/sell">Become a seller</Link>
            <Link to="/seller">Seller portal</Link>
          </nav>
          <div>
            <div className="micro">Buying with confidence</div>
            <p>Pay on delivery or online · 7-day returns on wrong-fit parts · Prices include GST</p>
          </div>
        </div>
        <div className="container ftr__base">© {new Date().getFullYear()} PartPilot (working name). All brand names belong to their owners.</div>
      </footer>
    </>
  );
}
