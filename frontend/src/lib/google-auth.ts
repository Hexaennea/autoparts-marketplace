// "Continue with Google" through Firebase Authentication. Firebase runs the Google popup and hands
// back an ID token; the server verifies it (POST /api/auth/google) and starts its own session
// cookie, exactly like a password sign-in. Firebase's own session is dropped straight away.
// The SDK is loaded only when the button is pressed.

import { api } from "./api";
import { FIREBASE_WEB_CONFIG } from "./firebase-config";
import type { Session } from "./types";

/** Thrown when the person closed the popup: not an error worth showing. */
export class GoogleSignInCancelled extends Error {}

export async function signInWithGoogle(): Promise<Session & { created?: boolean }> {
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
