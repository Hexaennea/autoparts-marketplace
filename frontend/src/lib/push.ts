// Push notifications on this device: web browsers (Firebase Cloud Messaging web push) and the
// Android / iOS app (Capacitor, which loads this same site inside the app).
//
// The device gets a token from Firebase, and we register it with the server
// (POST /api/push/devices); the server's outbox worker pushes order updates to it.
// The Firebase SDK is loaded only when push is actually used, so other pages stay light.
//
// Web config and the VAPID key below are public by design: Firebase identifies the project with
// them; sending a push needs the server-side service-account key, which never reaches a browser.

import { api } from "./api";
import { FIREBASE_WEB_CONFIG } from "./firebase-config";

const VAPID_KEY = "BCRAswsHumvcIbOTgatBdzCHVBCZSjCTMHlysPcwrc8aGWt6i-FCRLP7UbeECtrp_P5g6WHb9XtXpTZqWbC_vlw";
const SW_URL = "/firebase-messaging-sw.js";
const TOKEN_KEY = "pp_push_token";

export type PushState = "unsupported" | "default" | "granted" | "denied";

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: { App?: { getInfo?: () => Promise<{ build: string }> } };
}
const capacitor = () => (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;

/** True inside the Android / iOS app. */
export function isNativeApp(): boolean {
  return Boolean(capacitor()?.isNativePlatform?.());
}

function nativePlatform(): "android" | "ios" {
  return capacitor()?.getPlatform?.() === "ios" ? "ios" : "android";
}

const storage = {
  get: () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } },
  set: (t: string) => { try { localStorage.setItem(TOKEN_KEY, t); } catch { /* private mode */ } },
  clear: () => { try { localStorage.removeItem(TOKEN_KEY); } catch { /* private mode */ } },
};

// ---- web -------------------------------------------------------------------------------------

async function webMessaging() {
  const [{ initializeApp, getApps }, messaging] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
  if (!(await messaging.isSupported())) return null;
  const app = getApps()[0] ?? initializeApp(FIREBASE_WEB_CONFIG);
  return { messaging, instance: messaging.getMessaging(app) };
}

function webBasicsSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && window.isSecureContext;
}

async function webToken(): Promise<string | null> {
  const m = await webMessaging();
  if (!m) return null;
  const registration = await navigator.serviceWorker.register(SW_URL);
  return m.messaging.getToken(m.instance, { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
}

// ---- native app --------------------------------------------------------------------------------

/** The last reason getting a push token failed on this device (shown in pushDiagnostics). */
let lastError: string | null = null;

/**
 * The Capacitor push plugin, wrapped in an object on purpose: the plugin is a Proxy that answers
 * EVERY property, including `then`, so returning it bare from an async function makes JavaScript
 * treat it as a promise and call a native "then" method that never replies (every push call on the
 * phone then hangs silently). Always use it as `(await nativePush()).push`.
 */
async function nativePush(): Promise<{ push: typeof import("@capacitor/push-notifications").PushNotifications }> {
  const mod = await import("@capacitor/push-notifications");
  return { push: mod.PushNotifications };
}

/** Ask Android/iOS for a token; resolves with it (or null if registration fails). */
async function nativeToken(): Promise<string | null> {
  const { push } = await nativePush();
  // Android 8+: an "Order updates" channel with sound and heads-up display.
  if (nativePlatform() === "android") {
    await withTimeout(push.createChannel({ id: "orders", name: "Order updates", description: "Orders, shipping and returns", importance: 5, visibility: 1, sound: "default", vibration: true }), 5000, "createChannel");
    // App builds that carry the Partzit tones (res/raw/tone_<group>.wav) get one channel per tone
    // group, which the server sends to. A channel's sound can't change once created, so each tone
    // has a channel of its own, and the phone's settings can switch each kind on or off.
    if (await appHasTones()) {
      for (const t of TONES) {
        await withTimeout(push.createChannel({ id: `pp_${t.group}`, name: t.label, description: t.description, importance: t.group === "admin" ? 4 : 5, visibility: 1, sound: `tone_${t.group}.wav`, vibration: true }), 5000, "createChannel");
      }
      // The single-tone channel of an earlier test build, now replaced by the ones above.
      await withTimeout(push.deleteChannel({ id: "orders_tone" }), 5000, "deleteChannel").catch(() => undefined);
    }
  }
  let finish: (token: string | null) => void = () => undefined;
  const result = new Promise<string | null>((resolve) => { finish = resolve; });
  const ok = await push.addListener("registration", (t) => finish(t.value));
  const failed = await push.addListener("registrationError", (e) => { lastError = `registration failed: ${e.error}`; finish(null); });
  const timer = setTimeout(() => { lastError = "no reply from Firebase in 20 s"; finish(null); }, 20_000);
  await withTimeout(push.register(), 10_000, "register");
  const token = await result;
  clearTimeout(timer);
  void ok.remove();
  void failed.remove();
  return token;
}

// ---- notification tones ------------------------------------------------------------------------

/** Tone groups: every notification kind maps to one (server/src/services/tones.ts decides which). */
export type ToneGroup = "new_order" | "update" | "alert" | "approval" | "admin";

export const TONES: readonly { group: ToneGroup; label: string; description: string }[] = [
  { group: "new_order", label: "New orders", description: "A new order is placed" },
  { group: "update", label: "Order updates", description: "Shipped, delivered and returns accepted" },
  { group: "alert", label: "Needs attention", description: "Cancellations, return requests, low stock, rejections" },
  { group: "approval", label: "Approvals", description: "Accounts and listings approved" },
  { group: "admin", label: "Admin tasks", description: "Applications and listings to review" },
];

const isToneGroup = (v: unknown): v is ToneGroup => TONES.some((t) => t.group === v);

/** First Android app build (versionCode) that ships the tone files in res/raw. */
const TONE_MIN_BUILD = 3;

/** True when this app build has the tone files. Older builds fall back to the phone's default sound. */
async function appHasTones(): Promise<boolean> {
  try {
    // The app's built-in App plugin, reached through the bridge (the web build doesn't bundle it).
    const app = capacitor()?.Plugins?.App;
    if (!app?.getInfo) return false;
    const info = await withTimeout(app.getInfo(), 4000, "getInfo");
    return Number(info.build) >= TONE_MIN_BUILD;
  } catch {
    return false;
  }
}

const SOUND_KEY = "pp_notification_sound";
const players = new Map<ToneGroup, HTMLAudioElement>();
let lastToneAt = 0;

/** Whether this device plays notification tones while the site is open (on by default). */
export function toneEnabled(): boolean {
  try { return localStorage.getItem(SOUND_KEY) !== "off"; } catch { return true; }
}

export function setToneEnabled(on: boolean): void {
  try { localStorage.setItem(SOUND_KEY, on ? "on" : "off"); } catch { /* private mode */ }
}

/** When a tone last played (so a push and the bell's next check don't both chime). */
export function msSinceLastTone(): number {
  return Date.now() - lastToneAt;
}

/** Play a group's tone once. Browsers may refuse until the user has clicked on the page; that's fine. */
export function playTone(group: ToneGroup = "update", force = false): void {
  if (!force && !toneEnabled()) return;
  lastToneAt = Date.now();
  try {
    let audio = players.get(group);
    if (!audio) {
      audio = new Audio(`/tone-${group.replace("_", "-")}.wav`);
      players.set(group, audio);
    }
    audio.currentTime = 0;
    void audio.play().catch(() => undefined);
  } catch {
    /* no audio on this device */
  }
}

/** The tone group a push or notification asks for (unknown values get the update tone). */
export function toneOf(value: unknown): ToneGroup {
  return isToneGroup(value) ? value : "update";
}

// ---- shared ----------------------------------------------------------------------------------

/** Rejects if the app's native side doesn't answer in time (a broken bridge never replies at all). */
function withTimeout<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => { lastError = `${what}: no reply from the app in ${ms / 1000} s`; reject(new Error(lastError)); }, ms);
    work.then((v) => { clearTimeout(timer); resolve(v); }, (e: unknown) => { clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e))); });
  });
}

/** Current permission on this device (without asking). */
export async function pushState(): Promise<PushState> {
  if (isNativeApp()) {
    const p = await withTimeout((await nativePush()).push.checkPermissions(), 5000, "checkPermissions");
    return p.receive === "granted" ? "granted" : p.receive === "denied" ? "denied" : "default";
  }
  if (!webBasicsSupported()) return "unsupported";
  if (!(await webMessaging().catch(() => null))) return "unsupported";
  return Notification.permission === "default" ? "default" : Notification.permission;
}

/**
 * One line describing why push may not work on this device, shown on the notifications page when
 * alerts can't be turned on (so a screenshot tells us the cause).
 */
export async function pushDiagnostics(): Promise<string> {
  const parts: string[] = [];
  const cap = capacitor();
  parts.push(`app ${cap ? "bridge" : "none"}${cap?.getPlatform ? `/${cap.getPlatform()}` : ""}`);
  parts.push(`native ${isNativeApp() ? "yes" : "no"}`);
  if (isNativeApp()) {
    try {
      const p = await withTimeout((await nativePush()).push.checkPermissions(), 4000, "checkPermissions");
      parts.push(`permission ${p.receive}`);
    } catch (err) {
      parts.push(`plugin error: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    parts.push(`sw ${"serviceWorker" in navigator ? "yes" : "no"}`);
    parts.push(`pushmanager ${"PushManager" in window ? "yes" : "no"}`);
    parts.push(`notification ${"Notification" in window ? Notification.permission : "none"}`);
    parts.push(`secure ${window.isSecureContext ? "yes" : "no"}`);
  }
  parts.push(`token ${storage.get() ? "saved" : "none"}`);
  if (lastError) parts.push(`last error: ${lastError}`);
  return parts.join(" · ");
}

async function registerToken(token: string): Promise<void> {
  await api.post("/api/push/devices", { token, platform: isNativeApp() ? nativePlatform() : "web" });
  storage.set(token);
}

/** Ask permission (a user click must call this), get a token and register it for the signed-in user. */
export async function enablePush(): Promise<PushState> {
  if (isNativeApp()) {
    const { push } = await nativePush();
    const p = await withTimeout(push.requestPermissions(), 60_000, "requestPermissions");
    if (p.receive !== "granted") return p.receive === "denied" ? "denied" : "default";
  } else {
    if (!webBasicsSupported()) return "unsupported";
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return permission === "denied" ? "denied" : "default";
  }
  const token = isNativeApp() ? await nativeToken() : await webToken();
  if (!token) throw new Error(`Couldn't turn on notifications on this device${lastError ? ` (${lastError})` : ""}. Try again in a moment.`);
  await registerToken(token);
  return "granted";
}

/**
 * After sign-in or on app start: if this device already allowed notifications, make sure its token
 * is registered to whoever is signed in now (tokens rotate, and phones are shared). Never prompts.
 */
export async function syncPushRegistration(): Promise<void> {
  try {
    if ((await pushState()) !== "granted") return;
    const token = isNativeApp() ? await nativeToken() : await webToken();
    if (token) await registerToken(token);
  } catch (err) {
    /* offline or blocked: the next visit retries */
    lastError = err instanceof Error ? err.message : String(err);
  }
}

/** Before signing out: stop pushes to this device for the account that is leaving. */
export async function unregisterPush(): Promise<void> {
  const token = storage.get();
  if (!token) return;
  try {
    await api.post("/api/push/devices/remove", { token });
  } catch {
    /* signed out already; the server drops dead tokens on its own */
  }
  storage.clear();
}

export interface IncomingPush {
  title: string;
  body: string;
  link: string | null;
  tone: ToneGroup;
}

/**
 * Listen for pushes that arrive while the site is open, and (in the app) for taps on a notification.
 *
 * Browsers do not show a push as a system notification when the site is open in front: Firebase
 * hands it to the page instead. So the page shows it itself (system popup with sound, plus the
 * caller's in-page message); otherwise a seller watching the portal would never see new orders pop up.
 * Returns a cleanup function.
 */
export async function listenForPushes(onMessage: (push: IncomingPush) => void, onOpen: (link: string) => void): Promise<() => void> {
  if (isNativeApp()) {
    const { push } = await nativePush();
    const a = await push.addListener("pushNotificationReceived", (n) => {
      const data = (n.data ?? {}) as Record<string, string>;
      onMessage({ title: n.title ?? "Partzit", body: n.body ?? "", link: data.link ?? null, tone: toneOf(data.tone) });
    });
    const b = await push.addListener("pushNotificationActionPerformed", (e) => {
      const link = (e.notification.data as Record<string, string> | undefined)?.link;
      if (link) onOpen(link);
    });
    return () => { void a.remove(); void b.remove(); };
  }
  if (!webBasicsSupported() || Notification.permission !== "granted") return () => undefined;
  const m = await webMessaging().catch(() => null);
  if (!m) return () => undefined;
  return m.messaging.onMessage(m.instance, (payload) => {
    const incoming: IncomingPush = {
      title: payload.notification?.title ?? "Partzit",
      body: payload.notification?.body ?? "",
      link: payload.data?.link ?? null,
      tone: toneOf(payload.data?.tone),
    };
    // The page plays the Partzit tone itself, so the popup stays silent (no double sound).
    void showSystemNotification(incoming, payload.data ?? {}, toneEnabled());
    onMessage(incoming);
  });
}

/** Show a push as a system notification from the page (the service worker handles its click). */
export async function showSystemNotification(push: IncomingPush, data: Record<string, string>, silent = false): Promise<void> {
  try {
    const registration = await navigator.serviceWorker.getRegistration(SW_URL);
    if (!registration) return;
    await registration.showNotification(push.title, {
      body: push.body,
      icon: "/favicon.svg",
      tag: data.notification_id ? `pp-${data.notification_id}` : undefined,
      silent,
      // Same shape Firebase uses, so the service worker's click handler opens the right page.
      data: { FCM_MSG: { data } },
    });
  } catch {
    /* the in-page message still shows */
  }
}
