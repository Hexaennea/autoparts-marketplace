// "Continue with Google" through Firebase Authentication. Firebase runs the Google popup and hands
// back an ID token; the server verifies it (POST /api/auth/google) and starts its own session
// cookie, exactly like a password sign-in. Firebase's own session is dropped straight away.
// The SDK is loaded only when the button is pressed.
//
// Inside the Android / iOS app Google refuses its popup (an embedded web view is not allowed to
// sign in), so there the app's native plugin (@capacitor-firebase/authentication) shows the phone's
// own Google account picker and signs in to the same Firebase project; we take its Firebase ID
// token and send it to the same server endpoint.

import { api } from "./api";
import { FIREBASE_WEB_CONFIG } from "./firebase-config";
import { isNativeApp } from "./push";
import type { Session } from "./types";

/** Thrown when the person closed the popup: not an error worth showing. */
export class GoogleSignInCancelled extends Error {}

interface CapacitorGlobal { isPluginAvailable?: (name: string) => boolean }

/**
 * Can this device show "Continue with Google"? Always in a browser; in the app only when the app
 * build includes the native sign-in plugin (older installed apps don't, and would fail).
 */
export function googleSignInAvailable(): boolean {
  if (!isNativeApp()) return true;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return Boolean(cap?.isPluginAvailable?.("FirebaseAuthentication"));
}

/**
 * The native plugin, wrapped in an object on purpose: a Capacitor plugin is a Proxy that answers
 * every property, `then` included, so returning it bare from an async function would make
 * JavaScript wait on a native "then" call that never replies (see nativePush in push.ts).
 */
async function nativeAuth(): Promise<{ auth: typeof import("@capacitor-firebase/authentication").FirebaseAuthentication }> {
  const mod = await import("@capacitor-firebase/authentication");
  return { auth: mod.FirebaseAuthentication };
}

async function nativeIdToken(): Promise<string> {
  const { auth } = await nativeAuth();
  try {
    await auth.signInWithGoogle();
    const { token } = await auth.getIdToken();
    return token;
  } catch (err) {
    const text = String((err as { message?: string }).message ?? err);
    console.warn("Google sign-in (app):", text);
    if (/cancel/i.test(text)) throw new GoogleSignInCancelled();
    if (/no credentials/i.test(text)) throw new Error("No Google account found on this phone. Add one in the phone's Settings, or sign in with email.");
    throw new Error("Google sign-in failed. Please try again, or sign in with email.");
  } finally {
    // Our server session is the only one that matters; don't keep the app's Firebase one.
    void auth.signOut().catch(() => undefined);
  }
}

export async function signInWithGoogle(): Promise<Session & { created?: boolean }> {
  if (isNativeApp()) {
    const idToken = await nativeIdToken();
    return api.post<Session & { created?: boolean }>("/api/auth/google", { id_token: idToken });
  }
  const [{ initializeApp, getApps }, auth] = await Promise.all([import("firebase/app"), import("firebase/auth")]);
  const app = getApps()[0] ?? initializeApp(FIREBASE_WEB_CONFIG);
  const instance = auth.getAuth(app);
  const provider = new auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  let idToken: string;
  try {
    const result = await auth.signInWithPopup(instance, provider);
    idToken = await result.user.getIdToken();
  } catch (err) {
    const code = (err as { code?: string }).code ?? "";
    console.warn("Google sign-in:", code || err);
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") throw new GoogleSignInCancelled();
    if (code === "auth/popup-blocked") throw new Error("Your browser blocked the Google window. Allow pop-ups for this site and try again.");
    if (code === "auth/operation-not-allowed" || code === "auth/configuration-not-found") throw new Error("Google sign-in isn't switched on for this site yet.");
    if (code === "auth/unauthorized-domain") throw new Error("Google sign-in isn't allowed on this web address yet.");
    throw new Error("Google sign-in failed. Please try again.");
  } finally {
    // Our server session is the only one that matters; don't leave a Firebase one in storage.
    void auth.signOut(instance).catch(() => undefined);
  }
  return api.post<Session & { created?: boolean }>("/api/auth/google", { id_token: idToken });
}
