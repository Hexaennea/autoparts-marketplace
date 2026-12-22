// The mechanic counter. A garage is in a hurry: pick the car, type the part, add, order. So this
// screen is one plain page with big buttons and nothing to look at — no pictures to wait for, no
// menus to open, no animation. Everything else (returns, invoices, addresses) is one tap away in
// the regular site.
import { useEffect, useMemo, useRef, useState } from "react";
import { LuCheck, LuLogOut, LuPackage, LuMinus, LuPlus, LuRotateCcw, LuSearch, LuTrash2, LuX } from "react-icons/lu";
import { api, errorMessage, ApiError } from "../../lib/api";
import { date, rupees } from "../../lib/format";
import { invalidate, useDebounced, useQuery } from "../../lib/query";
import { Link, Redirect, useRouter } from "../../lib/router";
import type { Address, Order, ProductCard, SearchResult, Session, Variant, Vehicle } from "../../lib/types";
import { useAuth, useCart, useConfig, useToast, useVehicle } from "../../state/app";
import { Alert, Button, Dialog, Field, Skeleton } from "../../ui/core";
import { useSignOut } from "../../ui/exitConfirm";
import { LanguageSwitch } from "../../ui/language";
import { VehicleSelector } from "../../ui/vehicle";
import { Logo } from "../../layouts/StoreLayout";
import { AddressForm } from "../store/AddressForm";
import { PasswordInput } from "../store/Auth";
import "../../styles/mechanic.css";

interface MechanicProfile { id: number; garage_name: string; phone: string; city: string; state: string; pincode: string; status: "pending" | "approved" | "rejected" | "suspended"; tier: 1 | 2; note: string | null; approved_at: string | null }
/** Orders, parts bought (after discount, without delivery) and trade discount saved; see the rule in server/src/api/mechanic.ts. */
interface SavingsPeriod { orders: number; spent_paise: number; saved_paise: number }
interface MechanicHome {
  mechanic: MechanicProfile;
  terms: { tier: 1 | 2; discount_bps: number } | null;
  tiers: { tier: 1 | 2; discount_bps: number }[];
  garage: { id: number; year: number; nickname: string | null; variant: Variant }[];
  address: Omit<Address, "is_default"> | null;
  frequent: ProductCard[];
  recent_orders: { id: number; number: string; created_at: string; total_paise: number; discount_paise?: number; status_label: string; items: { product_id: number; title: string; part_number: string; quantity: number }[] }[];
  savings?: { this_month: SavingsPeriod; last_month: SavingsPeriod; all_time: SavingsPeriod; by_tier: (SavingsPeriod & { tier: 1 | 2 })[] };
  order_counts?: { to_pay: number; in_progress: number; delivered: number; returns: number; cancelled: number };
}

/** What a mechanic types most. One tap fills the search box. */
const QUICK_PARTS = ["Brake pads", "Oil filter", "Air filter", "Engine oil", "Spark plug", "Clutch", "Battery", "Wiper", "Bulb", "Shock absorber", "Coolant", "Belt"];

const INDIAN_STATES = [
  "Andaman and Nicobar Islands", "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chandigarh", "Chhattisgarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jammu and Kashmir", "Jharkhand",
  "Karnataka", "Kerala", "Ladakh", "Lakshadweep", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha",
  "Puducherry", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
];

const tradePrice = (listPaise: number, discountBps: number) => Math.round((listPaise * (10_000 - discountBps)) / 10_000);
const percent = (bps: number) => `${bps / 100}%`;
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "") : `${Date.now()}${Math.random().toString(36).slice(2)}`.padEnd(24, "0")).slice(0, 32);

function Shell({ children, bar }: { children: React.ReactNode; bar?: React.ReactNode }) {
  return (
    <div className="mx">
      <header className="mx-top">
        <Logo />
        <span className="mx-top__tag">Mechanic</span>
        <div className="mx-top__right">{bar}<LanguageSwitch /></div>
      </header>
      <main id="main" className="mx-main">{children}</main>
    </div>
  );
}

/* ------------------------------------------------ loading ------------------------------------------------ */

/** Placeholder part rows, the same boxes as PartRow, while a search runs. */
function SkeletonParts({ rows = 4 }: { rows?: number }) {
  return (
    <ul className="mx-parts" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="mx-part">
          <Skeleton height={56} width={56} style={{ borderRadius: 8 }} />
          <div className="mx-part__main">
            <Skeleton height={15} width={`${[70, 56, 82, 64][i % 4]}%`} />
            <Skeleton height={11} width="40%" style={{ marginTop: 8 }} />
            <Skeleton height={18} width={90} style={{ marginTop: 8, borderRadius: 999 }} />
          </div>
          <div className="mx-part__price"><Skeleton height={18} width={64} /></div>
          <div className="mx-part__buy"><Skeleton height={36} width={150} style={{ borderRadius: 10 }} /></div>
        </li>
      ))}
    </ul>
  );
}

/** The counter's layout (car, part search, order) as grey boxes while it loads. */
function CounterSkeleton() {
  return (
    <Shell bar={<Skeleton onDark height={34} width={150} style={{ borderRadius: 8 }} />}>
      <div role="status" aria-busy="true">
        <span className="sr-only">Loading</span>
        <Skeleton height={38} style={{ borderRadius: 12, marginBottom: 16 }} />
        <div className="mx-cols">
          <div className="mx-left">
            <section className="mx-card">
              <Skeleton height={20} width={90} />
              <div className="mx-chips">{[150, 130, 96, 84].map((w, i) => <Skeleton key={i} height={34} width={w} style={{ borderRadius: 999 }} />)}</div>
            </section>
            <section className="mx-card">
              <Skeleton height={20} width={90} />
              <Skeleton height={46} style={{ borderRadius: 12, marginTop: 12 }} />
              <div className="mx-chips mx-chips--quick">{[90, 110, 80, 100, 86].map((w, i) => <Skeleton key={i} height={30} width={w} style={{ borderRadius: 999 }} />)}</div>
              <Skeleton height={16} width={170} style={{ marginTop: 18 }} />
              <SkeletonParts rows={3} />
            </section>
          </div>
          <aside className="mx-card mx-order">
            <Skeleton height={20} width={110} />
            <Skeleton height={14} width="80%" style={{ marginTop: 16 }} />
            <Skeleton height={14} width="60%" style={{ marginTop: 10 }} />
            <Skeleton height={46} style={{ borderRadius: 12, marginTop: 24 }} />
          </aside>
        </div>
      </div>
    </Shell>
  );
}

/* ------------------------------------------------ sign in ------------------------------------------------ */

function MechanicLogin() {
  const { setSession } = useAuth();
  const { demo_mode } = useConfig();
  const { navigate } = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: string, p: string) => {
    setBusy(true);
    setError(null);
    try {
      const session = await api.post<Session>("/api/auth/login", { email: e, password: p });
      invalidate("/api/", { drop: true });
      setSession(session);
      navigate("/mechanic", { replace: true });
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Shell>
      <div className="mx-card mx-auth">
        <h1>Mechanic sign in</h1>
        <p className="mx-muted">For garages and workshops. Order parts at your trade price.</p>
        {error && <Alert kind="bad">{error}</Alert>}
        <form className="mx-form" onSubmit={(ev) => { ev.preventDefault(); void submit(email, password); }}>
          <Field label="Email">{(p) => <input className="input mx-input" {...p} type="email" autoComplete="email" value={email} onChange={(ev) => setEmail(ev.target.value)} required maxLength={254} />}</Field>
          <Field label="Password">{(p) => <PasswordInput {...p} value={password} onChange={setPassword} autoComplete="current-password" />}</Field>
          <Button type="submit" variant="primary" size="lg" block busy={busy}>Sign in</Button>
        </form>
        {demo_mode && (
          <Button block onClick={() => void submit("ravi.garage@partpilot.test", "Demo@12345")}>Demo mechanic (Tier 2)</Button>
        )}
        <p className="mx-muted">New garage? <Link to="/mechanic/join">Register your garage</Link></p>
        <p className="mx-muted"><Link to="/">Go to the regular store</Link></p>
      </div>
    </Shell>
  );
}

/* ------------------------------------------------ register ------------------------------------------------ */

function MechanicJoin() {
  const { user, setSession, refresh } = useAuth();
  const { navigate } = useRouter();
  const toast = useToast();
  const [form, setForm] = useState({ full_name: "", email: "", password: "", garage_name: "", phone: "", line1: "", city: "", state: "", pincode: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: "" })); };
  if (user?.mechanic) return <Redirect to="/mechanic" />;
  if (user && user.role === "admin") {
    return <Shell><div className="mx-card mx-auth"><h1>Register your garage</h1><Alert kind="warn">Admin accounts can't be mechanic accounts. Use a separate account.</Alert><Button to="/" block>Go to the regular store</Button></div></Shell>;
  }
  const submit = async () => {
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      if (!user) {
        const session = await api.post<Session>("/api/auth/register", { full_name: form.full_name, email: form.email, password: form.password, phone: form.phone });
        setSession(session);
      }
      await api.post("/api/mechanic/apply", { garage_name: form.garage_name, phone: form.phone, line1: form.line1, city: form.city, state: form.state, pincode: form.pincode });
      invalidate("/api/", { drop: true });
      await refresh();
      toast("Application received. We'll check your garage and switch on trade prices.");
      navigate("/mechanic", { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      setError(errorMessage(err));
    } finally { setBusy(false); }
  };
  return (
    <Shell>
      <div className="mx-card mx-auth mx-auth--wide">
        <h1>Register your garage</h1>
        <p className="mx-muted">We check each garage once. After approval every part shows your trade price. Your discount tier is set when your garage is approved.</p>
        {error && <Alert kind="bad">{error}</Alert>}
        <form className="mx-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          {!user && (
            <div className="mx-grid">
              <Field label="Your name" error={errors.full_name}>{(p) => <input className="input mx-input" {...p} value={form.full_name} onChange={set("full_name")} autoComplete="name" required maxLength={80} />}</Field>
              <Field label="Email" error={errors.email}>{(p) => <input className="input mx-input" {...p} type="email" value={form.email} onChange={set("email")} autoComplete="email" required maxLength={254} />}</Field>
              <Field label="Password" error={errors.password} hint="6 to 12 characters.">{(p) => <PasswordInput {...p} value={form.password} onChange={(v) => { setForm((f) => ({ ...f, password: v })); setErrors((x) => ({ ...x, password: "" })); }} autoComplete="new-password" />}</Field>
            </div>
          )}
          <div className="mx-grid">
            <Field label="Garage name" error={errors.garage_name}>{(p) => <input className="input mx-input" {...p} value={form.garage_name} onChange={set("garage_name")} required maxLength={80} />}</Field>
            <Field label="Mobile number" error={errors.phone}>{(p) => <input className="input mx-input" {...p} inputMode="numeric" value={form.phone} onChange={set("phone")} autoComplete="tel" required maxLength={20} />}</Field>
            <Field label="Garage address" error={errors.line1}>{(p) => <input className="input mx-input" {...p} value={form.line1} onChange={set("line1")} autoComplete="street-address" required maxLength={120} />}</Field>
            <Field label="City" error={errors.city}>{(p) => <input className="input mx-input" {...p} value={form.city} onChange={set("city")} required maxLength={60} />}</Field>
            <Field label="State" error={errors.state}>{(p) => <select className="select mx-input" {...p} value={form.state} onChange={set("state")} required><option value="">Choose state</option>{INDIAN_STATES.map((s) => <option key={s} value={s}>{s}</option>)}</select>}</Field>
            <Field label="PIN code" error={errors.pincode}>{(p) => <input className="input mx-input" {...p} inputMode="numeric" value={form.pincode} onChange={set("pincode")} required maxLength={6} />}</Field>
          </div>
          <Button type="submit" variant="primary" size="lg" block busy={busy}>Send for approval</Button>
        </form>
        {!user && <p className="mx-muted">Already registered? <Link to="/mechanic/login">Mechanic sign in</Link></p>}
      </div>
    </Shell>
  );
}

/* ------------------------------------------------ the counter ------------------------------------------------ */

function PartRow({ part, discountBps, inCart, onAdd }: { part: ProductCard; discountBps: number; inCart: number; onAdd: (id: number, qty: number) => Promise<void> }) {
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState(false);
  const price = discountBps ? tradePrice(part.price_paise, discountBps) : part.price_paise;
  return (
    <li className="mx-part">
      <div className="mx-part__img">{part.image ? <img src={part.image} alt="" loading="lazy" decoding="async" width={56} height={56} /> : <LuPackage aria-hidden="true" />}</div>
      <div className="mx-part__main">
        <div className="mx-part__title" translate="no">{part.title}</div>
        <div className="mx-part__meta"><span translate="no">{part.brand}</span> · <span className="pn" translate="no">{part.part_number}</span></div>
        <div className="mx-part__flags">
          {part.fits === true && <span className="mx-flag mx-flag--ok"><LuCheck aria-hidden="true" />Fits this car</span>}
          {part.fits === false && <span className="mx-flag mx-flag--bad"><LuX aria-hidden="true" />Doesn't fit this car</span>}
          {part.is_universal && <span className="mx-flag">Universal</span>}
          {!part.in_stock ? <span className="mx-flag mx-flag--bad">Out of stock</span> : part.low_stock ? <span className="mx-flag mx-flag--warn">Few left</span> : null}
          {inCart > 0 && <span className="mx-flag mx-flag--in">In order: {inCart}</span>}
        </div>
      </div>
      <div className="mx-part__price">
        <strong>{rupees(price)}</strong>
        {discountBps > 0 && <span className="mx-strike">{rupees(part.price_paise)}</span>}
      </div>
      <div className="mx-part__buy">
        <div className="mx-qty" role="group" aria-label="Quantity">
          <button type="button" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease quantity" disabled={qty <= 1}><LuMinus aria-hidden="true" /></button>
          <output>{qty}</output>
          <button type="button" onClick={() => setQty((q) => Math.min(20, q + 1))} aria-label="Increase quantity" disabled={qty >= 20}><LuPlus aria-hidden="true" /></button>
        </div>
        <button type="button" className="mx-add" disabled={!part.in_stock || busy} onClick={async () => { setBusy(true); await onAdd(part.id, qty); setBusy(false); setQty(1); }}>Add</button>
      </div>
    </li>
  );
}

function Counter({ home, reload }: { home: MechanicHome; reload: () => void }) {
  const { vehicle, setVehicle } = useVehicle();
  const cart = useCart();
  const toast = useToast();
  const { navigate } = useRouter();
  const signOut = useSignOut();
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [carOpen, setCarOpen] = useState(false);
  const [addressOpen, setAddressOpen] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<Order | null>(null);
  const [key, setKey] = useState(newKey);
  const box = useRef<HTMLInputElement>(null);
  const orderRef = useRef<HTMLElement>(null);
  const q = useDebounced(text.trim(), 250);
  const discount = home.terms?.discount_bps ?? 0;
  const results = useQuery<SearchResult>(q.length >= 2 ? "/api/search" : null, { q, vehicle: vehicle?.variant.id, fit: vehicle ? "only" : "all", per_page: 30 }, { keepPrevious: true });
  useEffect(() => { box.current?.focus(); }, []);

  const lines = useMemo(() => cart.quote?.groups.flatMap((g) => g.lines) ?? [], [cart.quote]);
  const inCart = (id: number) => lines.find((l) => l.product_id === id)?.quantity ?? 0;
  const summary = cart.quote?.summary;
  // No "added" pop-up: the row shows "In order: n" and the order on the right updates. Fewer things to read.
  const add = async (id: number, qty: number) => { await cart.add(id, qty); };
  const pickCar = (v: Vehicle | null) => { setVehicle(v); setCarOpen(false); box.current?.focus(); };
  const sameCar = (g: MechanicHome["garage"][number]) => vehicle?.variant.id === g.variant.id && vehicle.year === g.year;

  const place = async () => {
    if (!home.address) { setAddressOpen(true); return; }
    setPlacing(true);
    setError(null);
    try {
      await cart.settle(); // a +/- tapped just before still counts
      const order = await api.post<Order>("/api/orders", {
        address_id: home.address.id, payment_method: "online", idempotency_key: key,
        vehicle_label: vehicle ? `${vehicle.variant.make} ${vehicle.variant.model} ${vehicle.variant.name} (${vehicle.year})` : undefined,
      });
      invalidate("/api/orders");
      invalidate("/api/mechanic/home");
      await cart.reload();
      setKey(newKey());
      if (order.payment_method === "online" && order.payment) { navigate(`/orders/${order.id}/pay`); return; }
      setPlaced(order);
      setText("");
      reload();
    } catch (err) {
      setError(errorMessage(err));
      await cart.reload();
    } finally { setPlacing(false); }
  };
  const again = async (orderId: number) => {
    try {
      const r = await api.post<{ added: number; skipped: number }>(`/api/mechanic/reorder/${orderId}`);
      await cart.reload();
      toast(r.added ? (r.skipped ? "Added what is still in stock. Some parts are no longer available." : "Added to the order.") : "Those parts are no longer available.", r.added ? "ok" : "bad");
    } catch (err) { toast(errorMessage(err), "bad"); }
  };

  const list = q.length >= 2 ? results.data?.items : undefined;
  return (
    <Shell bar={<><span className="mx-top__who" translate="no">{home.mechanic.garage_name}</span><Link to="/" className="mx-top__link">Shop</Link>{user?.role === "seller" && <Link to="/seller" className="mx-top__link">Seller portal</Link>}<button type="button" className="mx-icon" onClick={signOut.ask} aria-label="Sign out" title="Sign out"><LuLogOut aria-hidden="true" /></button></>}>
      {signOut.dialog}
      {home.mechanic.status === "approved" && home.terms && (
        <div className="mx-terms">
          Tier {home.terms.tier} · {percent(home.terms.discount_bps)} off every part
          {home.mechanic.approved_at && <span className="mx-terms__since"> · Member since {date(home.mechanic.approved_at)}</span>}
        </div>
      )}
      {home.mechanic.status === "pending" && (
        <Alert kind="info" title="Your garage is being checked">
          You can order now at regular prices. Trade prices switch on as soon as we approve your garage
          {home.tiers.length > 0 ? <> ({home.tiers.map((t) => `Tier ${t.tier}: ${percent(t.discount_bps)} off`).join(", ")}).</> : "."}
        </Alert>
      )}
      {home.mechanic.status === "rejected" && <Alert kind="warn" title="Mechanic application not approved">{home.mechanic.note} You can still order at regular prices.</Alert>}
      {home.mechanic.status === "suspended" && <Alert kind="warn" title="Trade prices are switched off">{home.mechanic.note} Contact support to resolve this.</Alert>}

      <div className="mx-cols">
        <div className="mx-left">
          <section className="mx-card" aria-labelledby="mx-car">
            <h2 id="mx-car"><span className="mx-step">1</span>Car</h2>
            <div className="mx-chips">
              {home.garage.map((g) => (
                <button key={g.id} type="button" className={`mx-chip${sameCar(g) ? " is-on" : ""}`} aria-pressed={sameCar(g)} onClick={() => pickCar({ variant: g.variant, year: g.year })}>
                  <span translate="no">{g.variant.model} {g.variant.name}</span> · {g.year}
                </button>
              ))}
              {vehicle && !home.garage.some(sameCar) && (
                <button type="button" className="mx-chip is-on" aria-pressed="true" onClick={() => setCarOpen(true)}><span translate="no">{vehicle.variant.model} {vehicle.variant.name}</span> · {vehicle.year}</button>
              )}
              <button type="button" className="mx-chip mx-chip--plain" onClick={() => setCarOpen(true)}>Other car</button>
              <button type="button" className={`mx-chip mx-chip--plain${vehicle ? "" : " is-on"}`} aria-pressed={!vehicle} onClick={() => pickCar(null)}>Any car</button>
            </div>
          </section>

          <section className="mx-card" aria-labelledby="mx-part">
            <h2 id="mx-part"><span className="mx-step">2</span>Part</h2>
            <form className="mx-search" role="search" onSubmit={(e) => e.preventDefault()}>
              <LuSearch aria-hidden="true" />
              <input ref={box} className="mx-search__input" type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Part name or part number" aria-label="Search parts" autoComplete="off" maxLength={120} enterKeyHint="search" />
              {text && <button type="button" className="mx-icon" onClick={() => { setText(""); box.current?.focus(); }} aria-label="Clear"><LuX aria-hidden="true" /></button>}
            </form>
            <div className="mx-chips mx-chips--quick">
              {QUICK_PARTS.map((p) => <button key={p} type="button" className="mx-chip mx-chip--plain" onClick={() => { setText(p); box.current?.focus(); }}>{p}</button>)}
            </div>

            {q.length >= 2 ? (
              <>
                <p className="mx-muted" role="status">
                  {results.loading && !list ? <span className="sr-only">Searching…</span> : list && list.length ? (vehicle ? "Only parts that fit this car." : "Parts for any car. Pick a car to see only what fits.") : null}
                </p>
                {results.error && <Alert kind="bad">{results.error.message}</Alert>}
                {results.loading && !list && <SkeletonParts />}
                {list && list.length === 0 && <p className="mx-empty">No data found</p>}
                {list && list.length > 0 && <ul className="mx-parts">{list.map((p) => <PartRow key={p.id} part={p} discountBps={discount} inCart={inCart(p.id)} onAdd={add} />)}</ul>}
              </>
            ) : (
              <>
                {home.frequent.length > 0 && (
                  <>
                    <h3>You order these most</h3>
                    <ul className="mx-parts">{home.frequent.map((p) => <PartRow key={p.id} part={p} discountBps={discount} inCart={inCart(p.id)} onAdd={add} />)}</ul>
                  </>
                )}
                {home.recent_orders.length > 0 && (
                  <>
                    <h3>Recent orders</h3>
                    <ul className="mx-orders">
                      {home.recent_orders.map((o) => (
                        <li key={o.id}>
                          <div className="mx-orders__main">
                            <Link to={`/orders/${o.id}`} className="pn">{o.number}</Link>
                            <span className="mx-muted">{date(o.created_at)} · {rupees(o.total_paise)} · {o.status_label}</span>
                            {(o.discount_paise ?? 0) > 0 && <span className="mx-orders__save">Trade discount saved {rupees(o.discount_paise ?? 0)}</span>}
                            <span className="mx-orders__items" translate="no">{o.items.map((i) => `${i.quantity} × ${i.title}`).join(", ")}</span>
                          </div>
                          <button type="button" className="mx-again" onClick={() => void again(o.id)}><LuRotateCcw aria-hidden="true" />Order again</button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {home.frequent.length === 0 && home.recent_orders.length === 0 && <p className="mx-muted">Type a part name or number above, or tap one of the common parts.</p>}
              </>
            )}
          </section>

          <AccountSummary home={home} />
        </div>

        <aside className="mx-card mx-order" aria-labelledby="mx-order" ref={orderRef}>
          <h2 id="mx-order"><span className="mx-step">3</span>Order{summary && summary.item_count > 0 ? <span className="mx-count">{summary.item_count}</span> : null}</h2>
          {placed && (
            <div className="mx-done" role="status">
              <strong>Order placed</strong>
              <span>Order <Link to={`/orders/${placed.id}`} className="pn">{placed.number}</Link> · {rupees(placed.total_paise)}</span>
              <button type="button" className="mx-chip mx-chip--plain" onClick={() => { setPlaced(null); box.current?.focus(); }}>New order</button>
            </div>
          )}
          {lines.length === 0 && !placed && <p className="mx-muted">Nothing added yet.</p>}
          {cart.quote?.issues.map((i) => <Alert key={i.product_id} kind="warn">{i.title ? <span translate="no">{i.title}: </span> : null}{i.message}</Alert>)}
          {lines.length > 0 && (
            <>
              <ul className="mx-lines">
                {lines.map((l) => (
                  <li key={l.product_id}>
                    <div className="mx-lines__main">
                      <span className="mx-lines__title" translate="no">{l.title}</span>
                      <span className="mx-muted"><span className="pn" translate="no">{l.part_number}</span> · {rupees(l.price_paise)} each</span>
                      {l.list_price_paise !== undefined && l.list_price_paise > l.price_paise && (
                        <span className="mx-lines__trade">
                          <span className="mx-strike">{rupees(l.list_price_paise)}</span> list · saves {rupees((l.list_price_paise - l.price_paise) * l.quantity)}
                        </span>
                      )}
                    </div>
                    <div className="mx-qty mx-qty--sm" role="group" aria-label="Quantity">
                      <button type="button" onClick={() => void cart.setQuantity(l.product_id, l.quantity - 1)} aria-label="Decrease quantity" disabled={l.quantity <= 1}><LuMinus aria-hidden="true" /></button>
                      <output>{l.quantity}</output>
                      <button type="button" onClick={() => void cart.setQuantity(l.product_id, l.quantity + 1)} aria-label="Increase quantity" disabled={l.quantity >= l.max_quantity}><LuPlus aria-hidden="true" /></button>
                    </div>
                    <strong className="mx-lines__total">{rupees(l.line_total_paise)}</strong>
                    <button type="button" className="mx-icon" onClick={() => void cart.remove(l.product_id)} aria-label="Remove"><LuTrash2 aria-hidden="true" /></button>
                  </li>
                ))}
              </ul>
              {summary && (
                <dl className="mx-sum">
                  <div><dt>Parts at list price</dt><dd>{rupees(summary.items_paise + (summary.mechanic_discount_paise ?? 0))}</dd></div>
                  {(summary.mechanic_discount_paise ?? 0) > 0 && (
                    <div className="mx-sum__save">
                      <dt>Trade discount{cart.quote?.mechanic ? ` (Tier ${cart.quote.mechanic.tier} · ${percent(cart.quote.mechanic.discount_bps)})` : ""}</dt>
                      <dd>− {rupees(summary.mechanic_discount_paise ?? 0)}</dd>
                    </div>
                  )}
                  <div><dt>Delivery</dt><dd>{summary.shipping_paise ? rupees(summary.shipping_paise) : "Free"}</dd></div>
                  {summary.shipping_paise > 0 && cart.quote && (
                    <div className="mx-sum__note mx-sum__ship">
                      <dt>
                        {cart.quote.groups.filter((g) => g.shipping_paise > 0).map((g) => (
                          <span key={g.seller.id} className="mx-sum__ship-line">
                            {cart.quote!.groups.length > 1 && <span translate="no" className="mx-sum__ship-seller">{g.seller.name}</span>}
                            <span>Add {rupees(g.free_shipping_remaining_paise)} more at list price for free delivery.</span>
                          </span>
                        ))}
                        <span className="mx-sum__ship-line">Delivery is {rupees(cart.quote.rules.shipping_fee_paise)} per seller when that seller's parts are under {rupees(cart.quote.rules.free_shipping_threshold_paise)} at list price. Your trade discount does not count against it.</span>
                      </dt>
                    </div>
                  )}
                  <div className="mx-sum__total"><dt>Total</dt><dd>{rupees(summary.total_paise)}</dd></div>
                  <div className="mx-sum__note"><dt>Includes GST</dt><dd>{rupees(summary.gst_paise)}</dd></div>
                </dl>
              )}
              <div className="mx-ship">
                <div className="mx-ship__label">Deliver to</div>
                {home.address ? (
                  <div translate="no">{home.address.full_name}, {home.address.line1}{home.address.line2 ? `, ${home.address.line2}` : ""}, {home.address.city} {home.address.pincode}</div>
                ) : <div className="mx-muted">No delivery address yet.</div>}
                <button type="button" className="mx-link" onClick={() => setAddressOpen(true)}>{home.address ? "Change" : "Add address"}</button>
              </div>
              <p className="mx-pay mx-muted">Pay online: UPI, cards or net banking.</p>
              {error && <Alert kind="bad">{error}</Alert>}
              <button type="button" className="mx-place" disabled={placing || !summary} onClick={() => void place()}>
                {placing ? "Placing order…" : <>Place order<span>{summary ? rupees(summary.total_paise) : ""}</span></>}
              </button>
            </>
          )}
          <p className="mx-foot"><Link to="/orders">All orders</Link> · <Link to="/account">Account</Link> · <Link to="/">Regular store</Link></p>
        </aside>
      </div>

      {/* Phones: the order sits below the parts list, so a bar at the bottom keeps it one tap away. */}
      {summary && summary.item_count > 0 && (
        <div className="mx-bar">
          <span><strong>{summary.item_count}</strong> in order · <strong>{rupees(summary.total_paise)}</strong></span>
          <button type="button" className="mx-add" onClick={() => orderRef.current?.scrollIntoView({ block: "start" })}>Go to order</button>
        </div>
      )}

      <Dialog open={carOpen} onClose={() => setCarOpen(false)} title="Other car">
        <VehicleSelector layout="stack" submitLabel="Use this car" initial={vehicle} onSelect={(v) => pickCar(v)} />
      </Dialog>
      <Dialog open={addressOpen} onClose={() => setAddressOpen(false)} title="Delivery address" wide>
        <AddressForm initial={home.address ? { ...home.address, is_default: true } : undefined} onSaved={() => { setAddressOpen(false); invalidate("/api/me/addresses"); reload(); }} submitLabel="Save and use this address" />
      </Dialog>
    </Shell>
  );
}

/** Where orders stand and what the trade discount has saved. Kept below the parts: the counter comes first. */
function AccountSummary({ home }: { home: MechanicHome }) {
  const c = home.order_counts;
  const s = home.savings;
  if (!c && !s) return null;
  const stats: { label: string; value: number; to: string }[] = c ? [
    { label: "To pay", value: c.to_pay, to: "/orders?status=awaiting_payment" },
    { label: "In progress", value: c.in_progress, to: "/orders?status=active" },
    { label: "Delivered", value: c.delivered, to: "/orders?status=delivered" },
    { label: "Returns", value: c.returns, to: "/orders?status=returns" },
    { label: "Cancelled", value: c.cancelled, to: "/orders?status=cancelled" },
  ] : [];
  const rows: { label: string; p: SavingsPeriod }[] = s ? [
    { label: "This month", p: s.this_month },
    { label: "Last month", p: s.last_month },
    { label: "All time", p: s.all_time },
  ] : [];
  return (
    <section className="mx-card" aria-labelledby="mx-account">
      <h2 id="mx-account">Your account</h2>
      {stats.length > 0 && (
        <ul className="mx-stats" aria-label="Orders by status">
          {stats.map((x) => (
            <li key={x.label}><Link to={x.to}><strong>{x.value}</strong><span>{x.label}</span></Link></li>
          ))}
        </ul>
      )}
      {s && (
        <>
          <h3>Trade discount saved</h3>
          <div className="mx-table-wrap">
            <table className="mx-table">
              <thead><tr><th scope="col">Period</th><th scope="col">Orders</th><th scope="col">Parts bought</th><th scope="col">Saved</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.label} className={r.label === "All time" ? "mx-table__total" : undefined}>
                    <th scope="row">{r.label}</th><td>{r.p.orders}</td><td>{rupees(r.p.spent_paise)}</td><td className="mx-table__save">{rupees(r.p.saved_paise)}</td>
                  </tr>
                ))}
                {s.by_tier.map((t) => (
                  <tr key={`tier-${t.tier}`} className="mx-table__sub">
                    <th scope="row">At Tier {t.tier}</th><td>{t.orders}</td><td>{rupees(t.spent_paise)}</td><td className="mx-table__save">{rupees(t.saved_paise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mx-muted">Paid and cash-on-delivery orders only. Unpaid orders and cancelled or returned parts are left out. Parts bought is after the discount, without delivery.</p>
        </>
      )}
    </section>
  );
}

export default function MechanicApp() {
  const { user, ready } = useAuth();
  const { pathname } = useRouter();
  const home = useQuery<MechanicHome>(user?.mechanic ? "/api/mechanic/home" : null);
  // Keep showing the counter while its data refreshes (after an order), so the screen never blanks.
  const last = useRef<MechanicHome | null>(null);
  if (home.data) last.current = home.data;
  const data = home.data ?? (user?.mechanic ? last.current : null);
  if (!ready) return <CounterSkeleton />;
  if (pathname === "/mechanic/join") return <MechanicJoin />;
  if (!user) return <MechanicLogin />;
  if (!user.mechanic) return <Redirect to="/mechanic/join" />;
  if (pathname !== "/mechanic") return <Redirect to="/mechanic" />;
  if (home.error && !data) return <Shell><Alert kind="bad">{home.error.message}</Alert><Button onClick={home.reload}>Try again</Button></Shell>;
  if (!data) return <CounterSkeleton />;
  return <Counter home={data} reload={home.reload} />;
}
