// App-wide state: session, selected car, cart, toasts, runtime config.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { LuCircleAlert, LuCircleCheck, LuInfo, LuX } from "react-icons/lu";
import { api, errorMessage, onSessionExpired, setCsrf } from "../lib/api";
import { invalidate } from "../lib/query";
import { connectRealtime } from "../lib/realtime";
import { DEFAULT_THEME, type ThemeSettings, applyTheme, normalizeTheme, sameTheme } from "../lib/theme";
import { unregisterPush } from "../lib/push";
import type { AppConfig, Quote, Session, User, Vehicle } from "../lib/types";

/* ---------------- toasts ---------------- */

type ToastKind = "ok" | "bad" | "info";
interface Toast { id: number; kind: ToastKind; text: string; leaving?: boolean }
const ToastContext = createContext<(text: string, kind?: ToastKind) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  // A toast first plays its exit (styles/motion.css), then leaves the list.
  const dismiss = useCallback((id: number) => {
    setToasts((all) => all.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    window.setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), 180);
  }, []);
  const push = useCallback(
    (text: string, kind: ToastKind = "ok") => {
      const id = next.current++;
      setToasts((all) => [...all.slice(-2), { id, kind, text }]);
      window.setTimeout(() => dismiss(id), kind === "bad" ? 7000 : 4000);
    },
    [dismiss],
  );
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.kind}${t.leaving ? " is-leaving" : ""}`}>
            {t.kind === "ok" ? <LuCircleCheck /> : t.kind === "bad" ? <LuCircleAlert /> : <LuInfo />}
            <span>{t.text}</span>
            <button className="toast__close" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <LuX />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/* ---------------- session ---------------- */

interface AuthValue {
  user: User | null;
  ready: boolean;
  setSession: (session: Session) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue>({
  user: null, ready: false, setSession: () => undefined, refresh: async () => undefined, logout: async () => undefined,
});

/** Other tabs of this browser re-check who is signed in when this key changes (sign-in / sign-out). */
const AUTH_SIGNAL_KEY = "pp.auth";

function signalOtherTabs(): void {
  try {
    window.localStorage.setItem(AUTH_SIGNAL_KEY, String(Date.now()));
  } catch {
    /* storage unavailable: other tabs catch up when they are next focused */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  // Which account the cached data belongs to (undefined until the first session check).
  const owner = useRef<number | null | undefined>(undefined);

  // Every way the signed-in account can change (password, Google, register, mechanic sign-up, sign-out,
  // an expired session, another tab) goes through here, so one account's addresses, cart, orders or
  // customers are never shown to the next one.
  const adopt = useCallback((next: User | null) => {
    const id = next?.id ?? null;
    if (owner.current !== undefined && owner.current !== id) {
      invalidate("/api/", { drop: true });
      signalOtherTabs();
    }
    owner.current = id;
    // Same account, same details (a background re-check): keep the object so nothing re-renders.
    setUser((prev) => (prev && next && JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  }, []);

  const setSession = useCallback((session: Session) => {
    setCsrf(session.csrf);
    adopt(session.user);
  }, [adopt]);

  const refresh = useCallback(async () => {
    try {
      setSession(await api.get<Session>("/api/auth/session"));
    } finally {
      setReady(true);
    }
  }, [setSession]);

  const logout = useCallback(async () => {
    try {
      await unregisterPush(); // this device stops getting the leaving account's alerts
    } catch {
      /* a push problem must never keep someone signed in */
    }
    try {
      setSession(await api.post<Session>("/api/auth/logout"));
    } catch {
      // The server session is already gone (expired, or signed out in another tab) or the network
      // failed: still leave this screen signed out, then ask the server what is true.
      adopt(null);
      await refresh().catch(() => undefined);
    }
  }, [setSession, adopt, refresh]);

  useEffect(() => {
    void refresh();
    onSessionExpired(() => adopt(null));
  }, [refresh, adopt]);

  // Signing in or out in another tab, or coming back to this one: make sure this tab shows the account
  // the browser is actually signed in as now.
  useEffect(() => {
    const recheck = () => { void refresh().catch(() => undefined); };
    const onStorage = (e: StorageEvent) => { if (e.key === AUTH_SIGNAL_KEY) recheck(); };
    const onVisible = () => { if (document.visibilityState === "visible") recheck(); };
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const value = useMemo(() => ({ user, ready, setSession, refresh, logout }), [user, ready, setSession, refresh, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

/* ---------------- runtime config ---------------- */

const DEFAULT_CONFIG: AppConfig = { app_name: "Partzit", demo_mode: false, payments_test_mode: false, max_addresses: 3, theme: DEFAULT_THEME };
const ConfigContext = createContext<AppConfig & { setTheme: (t: ThemeSettings) => void }>({ ...DEFAULT_CONFIG, setTheme: () => undefined });

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const setTheme = useCallback((raw: unknown) => {
    const theme = normalizeTheme(raw);
    setConfig((c) => (sameTheme(c.theme, theme) ? c : { ...c, theme }));
    applyTheme(theme);
  }, []);
  useEffect(() => {
    api.get<AppConfig>("/api/config").then((c) => { setConfig({ ...c, theme: normalizeTheme(c.theme) }); applyTheme(normalizeTheme(c.theme)); }).catch(() => undefined);
  }, []);
  // A super admin's theme change reaches every open tab and the app at once.
  useEffect(() => connectRealtime((event) => { if (event.type === "theme") setTheme(event.theme); }), [setTheme]);
  const value = useMemo(() => ({ ...config, setTheme }), [config, setTheme]);
  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>;
}

export const useConfig = () => useContext(ConfigContext);

/* ---------------- my car ---------------- */

const VEHICLE_KEY = "pp.vehicle";

interface VehicleValue {
  vehicle: Vehicle | null;
  setVehicle: (vehicle: Vehicle | null) => void;
  label: string | null;
}

const VehicleContext = createContext<VehicleValue>({ vehicle: null, setVehicle: () => undefined, label: null });

function loadVehicle(): Vehicle | null {
  try {
    const raw = window.localStorage.getItem(VEHICLE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Vehicle;
    return parsed?.variant?.id && parsed.year ? parsed : null;
  } catch {
    return null;
  }
}

export function vehicleLabel(v: Vehicle): string {
  return `${v.variant.make} ${v.variant.model} ${v.variant.name} · ${v.year}`;
}

export function VehicleProvider({ children }: { children: ReactNode }) {
  const [vehicle, setVehicleState] = useState<Vehicle | null>(loadVehicle);
  const setVehicle = useCallback((next: Vehicle | null) => {
    setVehicleState(next);
    try {
      if (next) window.localStorage.setItem(VEHICLE_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(VEHICLE_KEY);
    } catch {
      /* storage unavailable (private mode) — keep in memory */
    }
  }, []);
  const value = useMemo(() => ({ vehicle, setVehicle, label: vehicle ? vehicleLabel(vehicle) : null }), [vehicle, setVehicle]);
  return <VehicleContext.Provider value={value}>{children}</VehicleContext.Provider>;
}

export const useVehicle = () => useContext(VehicleContext);

/* ---------------- cart ---------------- */

const CART_KEY = "pp.cart";
interface LocalLine { product_id: number; quantity: number }

interface CartValue {
  quote: Quote | null;
  count: number;
  loading: boolean;
  add: (productId: number, quantity?: number) => Promise<boolean>;
  setQuantity: (productId: number, quantity: number) => Promise<void>;
  remove: (productId: number) => Promise<void>;
  reload: () => Promise<void>;
  /** Wait until quantity changes made with +/- have reached the server (call before placing an order). */
  settle: () => Promise<void>;
}

const CartContext = createContext<CartValue>({
  quote: null, count: 0, loading: false, add: async () => false, setQuantity: async () => undefined,
  remove: async () => undefined, reload: async () => undefined, settle: async () => undefined,
});

function readLocal(): LocalLine[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CART_KEY) ?? "[]") as LocalLine[];
    return Array.isArray(parsed) ? parsed.filter((l) => Number.isInteger(l.product_id) && l.quantity > 0).slice(0, 50) : [];
  } catch {
    return [];
  }
}

function writeLocal(lines: LocalLine[]): void {
  try {
    window.localStorage.setItem(CART_KEY, JSON.stringify(lines));
  } catch {
    /* ignore */
  }
}

/**
 * The same quote with one line set to `quantity`: shown at once while the server reprices the cart.
 * Delivery and GST stay as they were until the server's answer replaces this.
 */
function withQuantity(q: Quote, productId: number, quantity: number): Quote {
  let delta = 0;
  const groups = q.groups.map((g) => {
    if (!g.lines.some((l) => l.product_id === productId)) return g;
    const lines = g.lines.map((l) => {
      if (l.product_id !== productId) return l;
      const total = l.price_paise * quantity;
      delta += total - l.line_total_paise;
      return { ...l, quantity, line_total_paise: total };
    });
    const items = lines.reduce((s, l) => s + l.line_total_paise, 0);
    return { ...g, lines, items_paise: items, subtotal_paise: items + g.shipping_paise, item_count: lines.reduce((n, l) => n + l.quantity, 0) };
  });
  const count = groups.reduce((n, g) => n + g.lines.reduce((m, l) => m + l.quantity, 0), 0);
  return { ...q, groups, summary: { ...q.summary, items_paise: q.summary.items_paise + delta, total_paise: q.summary.total_paise + delta, item_count: count } };
}

/** The same quote without one line (shown at once while the server confirms the removal). */
function withoutLine(q: Quote, productId: number): Quote {
  const line = q.groups.flatMap((g) => g.lines).find((l) => l.product_id === productId);
  const groups = q.groups.map((g) => ({ ...g, lines: g.lines.filter((l) => l.product_id !== productId) })).filter((g) => g.lines.length > 0);
  const issues = q.issues.filter((i) => i.product_id !== productId);
  if (!line) return { ...q, issues };
  return {
    ...q, groups, issues,
    summary: { ...q.summary, items_paise: q.summary.items_paise - line.line_total_paise, total_paise: q.summary.total_paise - line.line_total_paise, item_count: q.summary.item_count - line.quantity },
  };
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  const userId = user?.id ?? null;
  const toast = useToast();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [loading, setLoading] = useState(true); // true until the first load settles: no empty-cart flash
  const quoteRef = useRef(quote);
  quoteRef.current = quote;
  // Bumped by every change made here and by an account switch: an answer to an older request is
  // never shown over what the person has done since (or over another account's cart).
  const version = useRef(0);
  // Signed in: quantities chosen with +/- but not sent yet. Quick taps are sent as one request.
  const pending = useRef(new Map<number, number>());
  const timer = useRef<number | null>(null);
  const sending = useRef<Promise<void> | null>(null);

  const reload = useCallback(async () => {
    if (!ready) return;
    const v = version.current;
    setLoading(true);
    try {
      let next: Quote | null;
      if (userId !== null) {
        const local = readLocal();
        if (local.length) {
          next = await api.post<Quote>("/api/cart/merge", { items: local });
          writeLocal([]);
        } else next = await api.get<Quote>("/api/cart");
      } else {
        const local = readLocal();
        next = local.length ? await api.post<Quote>("/api/cart/preview", { items: local }) : null;
      }
      if (v === version.current) setQuote(next);
    } catch {
      /* keep last known cart */
    } finally {
      setLoading(false);
    }
  }, [userId, ready]);

  // Another account (or signed out): never show the previous account's cart, not even for a moment.
  const shownFor = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (shownFor.current !== undefined && shownFor.current !== userId) {
      version.current++;
      pending.current.clear();
      if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
      setQuote(null);
      setLoading(true);
    }
    shownFor.current = userId;
  }, [userId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** Send the quantities waiting in `pending`, one product at a time, until none are left. */
  const flush = useCallback((): Promise<void> => {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    if (sending.current) return sending.current; // the send already running picks up what is left
    const run = (async () => {
      try {
        while (pending.current.size) {
          const [productId, quantity] = pending.current.entries().next().value as [number, number];
          pending.current.delete(productId);
          const v = version.current;
          try {
            const next = await api.put<Quote>(`/api/cart/items/${productId}`, { quantity });
            if (v === version.current && !pending.current.size) setQuote(next);
          } catch (err) {
            toast(errorMessage(err), "bad");
            pending.current.clear();
            version.current++;
            await reload(); // show what the server really has
          }
        }
      } finally {
        sending.current = null;
      }
    })();
    sending.current = run;
    return run;
  }, [toast, reload]);

  const settle = useCallback(async () => {
    while (pending.current.size || sending.current) await flush();
  }, [flush]);

  const setQuantity = useCallback(
    async (productId: number, quantity: number) => {
      const line = quoteRef.current?.groups.flatMap((g) => g.lines).find((l) => l.product_id === productId);
      const q = Math.max(1, Math.min(20, line ? line.max_quantity : 20, quantity));
      version.current++;
      setQuote((prev) => (prev ? withQuantity(prev, productId, q) : prev));
      if (userId !== null) {
        pending.current.set(productId, q);
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => void flush(), 250);
        return;
      }
      const lines = readLocal();
      const existing = lines.find((l) => l.product_id === productId);
      if (existing) existing.quantity = q;
      else lines.push({ product_id: productId, quantity: q });
      writeLocal(lines);
      await reload();
    },
    [userId, reload, flush],
  );

  const add = useCallback(
    async (productId: number, quantity = 1) => {
      const shown = quoteRef.current?.groups.flatMap((g) => g.lines).find((l) => l.product_id === productId)?.quantity ?? 0;
      const current = pending.current.get(productId) ?? shown;
      try {
        if (userId !== null) {
          pending.current.delete(productId);
          const v = ++version.current;
          const next = await api.put<Quote>(`/api/cart/items/${productId}`, { quantity: Math.min(20, current + quantity) });
          if (v === version.current) setQuote(next);
        } else {
          const lines = readLocal();
          const existing = lines.find((l) => l.product_id === productId);
          if (existing) existing.quantity = Math.min(20, existing.quantity + quantity);
          else lines.push({ product_id: productId, quantity });
          writeLocal(lines);
          await reload();
        }
        return true;
      } catch (err) {
        toast(errorMessage(err), "bad");
        return false;
      }
    },
    [userId, reload, toast],
  );

  const remove = useCallback(
    async (productId: number) => {
      pending.current.delete(productId);
      const v = ++version.current;
      setQuote((prev) => (prev ? withoutLine(prev, productId) : prev));
      if (userId !== null) {
        try {
          const next = await api.del<Quote>(`/api/cart/items/${productId}`);
          if (v === version.current) setQuote(next);
        } catch (err) {
          toast(errorMessage(err), "bad");
          version.current++;
          await reload();
        }
        return;
      }
      writeLocal(readLocal().filter((l) => l.product_id !== productId));
      await reload();
    },
    [userId, reload, toast],
  );

  const value = useMemo(
    () => ({ quote, count: quote ? quote.groups.reduce((n, g) => n + g.lines.length, 0) : 0, loading, add, setQuantity, remove, reload, settle }),
    [quote, loading, add, setQuantity, remove, reload, settle],
  );
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export const useCart = () => useContext(CartContext);
