// Notifications: the header bell (store), the unread badge (seller portal nav) and the full list.
//
// One shared unread counter for the whole page: it polls /api/notifications/unread once a minute
// while the tab is visible, and right away when the tab comes back into view. With thousands of
// people signed in that is a few cheap, indexed requests per second at most.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LuBell, LuBellOff, LuBellRing, LuCheckCheck } from "react-icons/lu";
import emptyArt from "../assets/art/battery.svg";
import { api, errorMessage } from "../lib/api";
import { type IncomingPush, type PushState, TONES, enablePush, showSystemNotification, isNativeApp, listenForPushes, msSinceLastTone, playTone, pushDiagnostics, pushState, setToneEnabled, syncPushRegistration, toneEnabled, toneOf } from "../lib/push";
import { relative } from "../lib/format";
import { useQuery } from "../lib/query";
import { Link, useRouter, useSearchParams } from "../lib/router";
import type { AppNotification, Paged } from "../lib/types";
import { useAuth, useConfig, useToast } from "../state/app";
import { Button, Empty, ErrorState, PageHeader, Pagination, SkeletonList } from "./core";

const POLL_MS = 60_000;

// ---- shared unread counter -------------------------------------------------------------------

let unread = 0;
/** False until the first count arrives, so the first load never chimes. */
let known = false;
let subscribers = new Set<() => void>();
let timer: number | undefined;
let inFlight = false;

function setUnread(n: number) {
  if (n === unread) return;
  unread = n;
  subscribers.forEach((fn) => fn());
}

/** Fetch the unread count now (also called after marking things read elsewhere). */
export async function refreshUnread(): Promise<void> {
  if (inFlight || document.visibilityState === "hidden") return;
  inFlight = true;
  try {
    const { count } = await api.get<{ count: number }>("/api/notifications/unread");
    const grew = known && count > unread;
    known = true;
    setUnread(count);
    // Something new arrived without a push chiming for it (e.g. alerts are off on this device):
    // play the tone of the newest notification. A push that just chimed is left alone.
    if (grew && toneEnabled() && msSinceLastTone() > 15_000) {
      const latest = await api.get<Paged<AppNotification>>("/api/notifications", { per_page: 1 }).catch(() => null);
      const n = latest?.items[0];
      if (n && !n.read) playTone(toneOf(n.tone));
    }
  } catch {
    /* signed out or offline: keep the last value; the next poll retries */
  } finally {
    inFlight = false;
  }
}

const onVisible = () => {
  if (document.visibilityState === "visible") void refreshUnread();
};

function subscribe(fn: () => void) {
  subscribers.add(fn);
  if (subscribers.size === 1) {
    void refreshUnread();
    timer = window.setInterval(() => void refreshUnread(), POLL_MS);
    document.addEventListener("visibilitychange", onVisible);
  }
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0) {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      subscribers = new Set();
      known = false; // the next person signed in starts fresh: no chime for what's already there
    }
  };
}

/** Unread notification count for the signed-in user (0 when signed out). */
export function useUnreadCount(): number {
  const { user } = useAuth();
  const count = useSyncExternalStore(user ? subscribe : noopSubscribe, () => unread);
  return user ? count : 0;
}
const noopSubscribe = () => () => undefined;

/** Marks notifications read; false (nothing changed) if the request failed, e.g. offline. */
async function markRead(ids?: number[]): Promise<boolean> {
  let res: { unread: number };
  try {
    res = await api.post<{ unread: number }>("/api/notifications/read", ids ? { ids } : {});
  } catch {
    return false;
  }
  setUnread(res.unread);
  return true;
}

// ---- one notification --------------------------------------------------------------------------

function Item({ n, onOpen }: { n: AppNotification; onOpen: (n: AppNotification) => void }) {
  const content = (
    <>
      {!n.read && <span className="notice__dot" aria-label="Unread" />}
      <span className="notice__text">
        <span className="notice__title">{n.title}</span>
        <span className="notice__body">{n.body}</span>
        <span className="notice__time">{relative(n.created_at)}</span>
      </span>
    </>
  );
  const className = `notice ${n.read ? "" : "is-unread"}`;
  return n.link ? (
    <Link to={n.link} className={className} onClick={() => onOpen(n)}>{content}</Link>
  ) : (
    <button type="button" className={className} onClick={() => onOpen(n)}>{content}</button>
  );
}

// ---- wording for the reader ------------------------------------------------------------------------

/** Shoppers get order and delivery wording; sellers and admins also hear about listings. */
function useAudience(): "buyer" | "seller" | "admin" {
  const { user } = useAuth();
  const { pathname } = useRouter();
  if (pathname.startsWith("/admin")) return "admin";
  if (pathname.startsWith("/seller")) return "seller";
  return user?.role === "seller" || user?.role === "admin" ? user.role : "buyer";
}

const WORDING = {
  buyer: {
    subtitle: "Order, delivery and account updates from the last 90 days.",
    empty: "Updates about your orders, deliveries and account show up here.",
    alerts: "Order confirmations, shipping and refund updates",
  },
  seller: {
    subtitle: "Order, listing and account updates from the last 90 days.",
    empty: "Updates about your orders, listings and account show up here.",
    alerts: "New orders, shipping and returns",
  },
  admin: {
    subtitle: "Seller, listing and order updates from the last 90 days.",
    empty: "Updates about sellers, listings and orders show up here.",
    alerts: "New sellers, listings and orders",
  },
} as const;

// ---- push on this device ---------------------------------------------------------------------------

/**
 * "Get alerts on this device": asks the browser / phone for permission and registers it.
 * `compact` is the one-line version for the bell panel; otherwise a card for the notifications page.
 */
export function PushOptIn({ compact = false }: { compact?: boolean }) {
  const toast = useToast();
  const audience = useAudience();
  const { app_name } = useConfig();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    void pushState().then((s) => { if (alive) setState(s); }).catch(() => { if (alive) setState("unsupported"); });
    return () => { alive = false; };
  }, []);
  if (state === null) return null;
  if (state === "unsupported") {
    if (compact) return null;
    return (
      <div className="card push-optin">
        <div className="card__body row" style={{ "--gap": "12px" }}>
          <LuBellOff aria-hidden="true" className="push-optin__icon" />
          <div>
            <div className="strong">Alerts can't be turned on here</div>
            <div className="small muted">This browser or app doesn't support pop-up alerts. Updates still show in this list.</div>
            <DiagnosticsDisclosure />
          </div>
        </div>
      </div>
    );
  }
  if (state === "granted") return compact ? null : <PushTest where={isNativeApp() ? "phone" : "browser"} />;
  const where = isNativeApp() ? "phone" : "browser";
  const turnOn = async () => {
    setBusy(true);
    try {
      const result = await enablePush();
      setState(result);
      if (result === "granted") toast(`Notifications are on for this ${where}.`);
      else if (result === "denied") toast(`Notifications are blocked. Allow them in your ${where} settings.`, "bad");
    } catch (err) {
      toast(errorMessage(err), "bad");
    } finally { setBusy(false); }
  };
  if (state === "denied") {
    const text = `Notifications are blocked for this site. To get order alerts, allow notifications in your ${where} settings.`;
    return compact ? <p className="push-optin push-optin--compact small muted">{text}</p> : <div className="card push-optin"><div className="card__body small muted">{text}<DiagnosticsDisclosure /></div></div>;
  }
  if (compact) {
    return (
      <div className="push-optin push-optin--compact">
        <span className="small">Get {audience === "buyer" ? "order updates" : "order alerts"} on this {where}, even when the site is closed.</span>
        <Button size="sm" busy={busy} onClick={() => void turnOn()}>Turn on</Button>
      </div>
    );
  }
  return (
    <div className="card push-optin">
      <div className="card__body row row--wrap" style={{ justifyContent: "space-between" }}>
        <div className="row" style={{ "--gap": "12px" }}>
          <LuBellRing aria-hidden="true" className="push-optin__icon" />
          <div>
            <div className="strong">Get alerts on this {where}</div>
            <div className="small muted">{WORDING[audience].alerts} pop up with a sound, even when {app_name} isn't open.</div>
          </div>
        </div>
        <Button variant="primary" busy={busy} onClick={() => void turnOn()}>Turn on notifications</Button>
      </div>
    </div>
  );
}

/** The device check, folded away: only needed when alerts don't show up. */
function DiagnosticsDisclosure() {
  const [open, setOpen] = useState(false);
  return (
    <details className="history" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="xs">Device details</summary>
      {open && <PushDiagnostics />}
    </details>
  );
}

/** A small grey line saying what this device supports (for screenshots when alerts don't work). */
function PushDiagnostics({ refresh = 0 }: { refresh?: number }) {
  const [text, setText] = useState("");
  useEffect(() => { void pushDiagnostics().then(setText).catch(() => undefined); }, [refresh]);
  return text ? <div className="push-diag">{text}</div> : null;
}

/** Notifications are on: let the user check that popups really appear on this device. */
function PushTest({ where }: { where: string }) {
  const toast = useToast();
  const { app_name } = useConfig();
  const [busy, setBusy] = useState(false);
  const [checks, setChecks] = useState(0);
  const test = async () => {
    setBusy(true);
    try {
      // 1: straight from this page, no server involved. Missing => the device blocks popups.
      if (!isNativeApp()) {
        await showSystemNotification({ title: "Popup check 1 of 2", body: "This one comes straight from your browser.", link: "/notifications", tone: "update" }, { link: "/notifications" });
      }
      // 2: through the server and Firebase, like a real order alert.
      let res = await api.post<{ devices: number }>("/api/push/test");
      if (res.devices === 0) {
        // Allowed on the device but never registered with the server: register now, then retry.
        await enablePush();
        res = await api.post<{ devices: number }>("/api/push/test");
      }
      if (res.devices === 0) {
        toast(`This ${where} isn't registered for alerts. Turn notifications off and on again.`, "bad");
      } else {
        toast("Test sent. A popup should appear within a few seconds.");
      }
    } catch (err) {
      toast(errorMessage(err), "bad");
    } finally { setBusy(false); setChecks((c) => c + 1); }
  };
  // The two-step check is a troubleshooting tool, so it stays folded behind a small link.
  return (
    <div className="card push-optin">
      <div className="card__body stack" style={{ "--gap": "8px" }}>
        <div className="row" style={{ "--gap": "12px" }}>
          <LuBellRing aria-hidden="true" className="push-optin__icon" />
          <div className="strong">Notifications are on for this {where}</div>
        </div>
        <details className="history">
          <summary className="small">Test notifications</summary>
          <div className="stack" style={{ "--gap": "8px", marginTop: 8 }}>
            <div className="small muted">
              Sends two test popups: one from this {where} and one through our server.{" "}
              {isNativeApp()
                ? <>No popup? On the phone check Settings &rarr; Apps &rarr; {app_name} &rarr; Notifications (allowed, battery unrestricted).</>
                : <>No popup? On Windows check Settings &rarr; System &rarr; Notifications (Chrome on, Do not disturb off).</>}
            </div>
            <div><Button size="sm" busy={busy} onClick={() => void test()}>Send test notification</Button></div>
            <PushDiagnostics refresh={checks} />
          </div>
        </details>
      </div>
    </div>
  );
}

/** On/off for notification tones on this device, and a button to hear each one. */
function ToneSetting() {
  const { user } = useAuth();
  const [on, setOn] = useState(toneEnabled);
  // Admin tasks only ever reach admins.
  const tones = TONES.filter((t) => t.group !== "admin" || user?.role === "admin");
  return (
    <details className="card tone-setting">
      <summary className="card__body strong">Notification sounds</summary>
      <div className="card__body stack" style={{ "--gap": "8px", paddingTop: 0 }}>
      <label className="row small" style={{ "--gap": "8px" }}>
        <input type="checkbox" checked={on} onChange={(e) => { setToneEnabled(e.target.checked); setOn(e.target.checked); }} />
        Play a sound when a notification arrives
      </label>
      <table className="tone-table">
        <tbody>
          {tones.map((t) => (
            <tr key={t.group}>
              <th scope="row" className="small strong">{t.label}</th>
              <td className="small muted">{t.description}</td>
              <td><Button size="sm" variant="ghost" onClick={() => playTone(t.group, true)} aria-label={`Play the ${t.label} sound`}>Play</Button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="xs muted">
        {isNativeApp()
          ? <>These play while the app is open. When it's closed the phone plays them too; to change or silence one, open phone Settings &rarr; Apps &rarr; Partzit &rarr; Notifications.</>
          : <>These play while this site is open. When it's closed, your computer plays its own notification sound.</>}
      </p>
      </div>
    </details>
  );
}

/**
 * Mounted once for the whole app: keeps this device's push registration with whoever is signed in,
 * refreshes the bell when a push arrives while the site is open, and (in the app) opens the page a
 * tapped notification points to.
 */
export function PushBridge() {
  const { user } = useAuth();
  const { navigate } = useRouter();
  const toast = useToast();
  const userId = user?.id ?? null;
  useEffect(() => {
    if (userId === null) return;
    void syncPushRegistration();
    let cleanup: (() => void) | null = null;
    let alive = true;
    const onPush = (push: IncomingPush) => {
      playTone(push.tone);
      void refreshUnread();
      toast(push.title);
    };
    void listenForPushes(onPush, (link) => { if (link.startsWith("/")) navigate(link); }).then((fn) => {
      if (alive) cleanup = fn; else fn();
    });
    return () => { alive = false; cleanup?.(); };
  }, [userId, navigate, toast]);
  return null;
}

// ---- header bell (store) -----------------------------------------------------------------------

export function NotificationBell() {
  const { user } = useAuth();
  const { pathname } = useRouter();
  const count = useUnreadCount();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const page = await api.get<Paged<AppNotification> & { unread: number }>("/api/notifications", { per_page: 8 });
      setItems(page.items);
      setUnread(page.unread);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  if (!user) return null;
  const openItem = (n: AppNotification) => {
    setOpen(false);
    if (!n.read) void markRead([n.id]);
  };
  const label = count ? `Notifications, ${count} unread` : "Notifications";
  return (
    <div className="menu" ref={ref}>
      <button type="button" className="hdr-action hdr-bell" aria-label={label} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
        <LuBell aria-hidden="true" />
        {count > 0 && <span className="hdr-cart__count">{count > 99 ? "99+" : count}</span>}
      </button>
      {open && (
        <div className="menu__pop notices-pop" role="dialog" aria-label="Notifications">
          <div className="notices-pop__head">
            <strong>Notifications</strong>
            {count > 0 && (
              <button type="button" className="link-btn" onClick={async () => { if (!(await markRead())) return; setItems((list) => list?.map((n) => ({ ...n, read: true })) ?? null); }}>
                <LuCheckCheck aria-hidden="true" /> Mark all read
              </button>
            )}
          </div>
          <div className="notices-pop__list">
            {failed && <p className="small muted notices-pop__empty">Couldn't load notifications. <button type="button" className="link-btn" onClick={() => void load()}>Try again</button></p>}
            {!failed && items === null && <SkeletonList rows={3} lead trail={false} />}
            {items?.length === 0 && <p className="small muted notices-pop__empty">No notifications yet. Updates will show up here.</p>}
            {items?.map((n) => <Item key={n.id} n={n} onOpen={openItem} />)}
          </div>
          <PushOptIn compact />
          <Link to="/notifications" className="notices-pop__all" onClick={() => setOpen(false)}>See all notifications</Link>
        </div>
      )}
    </div>
  );
}

// ---- full page (store and seller portal) ---------------------------------------------------------

export function NotificationsPage() {
  const [params, update] = useSearchParams();
  const page = Number(params.get("page") ?? 1) || 1;
  const list = useQuery<Paged<AppNotification> & { unread: number }>("/api/notifications", { page });
  const d = list.data;
  const count = useUnreadCount();
  const words = WORDING[useAudience()];
  const openItem = (n: AppNotification) => {
    if (!n.read) {
      list.mutate((prev) => (prev ? { ...prev, items: prev.items.map((x) => (x.id === n.id ? { ...x, read: true } : x)) } : prev!));
      void markRead([n.id]);
    }
  };
  const markAll = async () => {
    if (!(await markRead())) return;
    list.mutate((prev) => (prev ? { ...prev, unread: 0, items: prev.items.map((x) => ({ ...x, read: true })) } : prev!));
  };
  return (
    <>
      <PageHeader
        title={<>Notifications{count > 0 && <span className="small muted"> · {count} unread</span>}</>}
        crumb="Notifications"
        subtitle={words.subtitle}
        actions={count > 0 ? <Button size="sm" icon={LuCheckCheck} onClick={() => void markAll()}>Mark all read</Button> : undefined}
      />
      <PushOptIn />
      <ToneSetting />
      {list.error && <ErrorState message={list.error.message} onRetry={list.reload} />}
      {!d && list.loading && <div className="card"><SkeletonList rows={5} lead trail={false} /></div>}
      {d?.total === 0 && <Empty art={emptyArt} title="No notifications yet">{words.empty}</Empty>}
      {d && d.total > 0 && (
        <div className="card notices-page">
          {d.items.map((n) => <Item key={n.id} n={n} onOpen={openItem} />)}
        </div>
      )}
      {d && <Pagination page={d.page} pages={d.pages} total={d.total} perPage={d.per_page} onPage={(p) => update({ page: p > 1 ? p : null })} />}
    </>
  );
}
