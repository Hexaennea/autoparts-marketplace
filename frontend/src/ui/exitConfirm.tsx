// "Are you sure you want to exit?" - asked before the two ways of leaving:
//
// 1. Signing out (the exit-door button in the seller / admin top bar, "Sign out" in the store's
//    account menu and in the phone app's More sheet): useSignOut() below.
// 2. The Android app's Back button when there is no page left to go back to, which would close the
//    app: <ExitConfirm />. Inside the app Back still goes back a page, and it closes an open popup
//    instead of changing the page underneath it.
//
// (2) needs the native App plugin (@capacitor/app in mobile/package.json). An installed app that was
// built before the plugin was added doesn't have it, so there Back keeps working as it always has.

import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { errorMessage } from "../lib/api";
import { isNativeApp } from "../lib/push";
import { useRouter } from "../lib/router";
import { useAuth, useConfig, useToast } from "../state/app";
import { Button, Dialog } from "./core";

/**
 * Sign out, after asking first. Render `dialog` somewhere in the component and call `ask()` from
 * the sign-out control.
 */
export function useSignOut(): { ask: () => void; dialog: ReactNode } {
  const { logout } = useAuth();
  const { app_name } = useConfig();
  const { navigate } = useRouter();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const ask = useCallback(() => setAsking(true), []);
  const cancel = () => { if (!busy) setAsking(false); };
  const confirm = async () => {
    setBusy(true);
    try {
      await logout();
      setAsking(false);
      toast("You're signed out.");
      navigate("/");
    } catch (err) {
      toast(errorMessage(err), "bad");
    } finally { setBusy(false); }
  };
  const dialog = (
    <Dialog
      open={asking}
      onClose={cancel}
      title="Sign out"
      footer={<><Button variant="ghost" onClick={cancel} disabled={busy}>Cancel</Button><Button variant="primary" busy={busy} onClick={() => void confirm()}>Exit</Button></>}
    >
      <p className="strong">Are you sure you want to exit?</p>
      <p className="small muted mt-2">You will be signed out of {app_name} on this device.</p>
    </Dialog>
  );
  return { ask, dialog };
}

/* ---------------- Android app: Back button on the first page ---------------- */

interface BackButtonEvent { canGoBack: boolean }
interface ListenerHandle { remove: () => Promise<void> }
interface AppPlugin {
  addListener(event: "backButton", listener: (e: BackButtonEvent) => void): Promise<ListenerHandle>;
  exitApp(): Promise<void>;
}
interface CapacitorGlobal { isPluginAvailable?: (name: string) => boolean }

function appPluginAvailable(): boolean {
  if (!isNativeApp()) return false;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return Boolean(cap?.isPluginAvailable?.("App"));
}

/**
 * The native plugin, wrapped in an object on purpose: a Capacitor plugin is a Proxy that answers
 * every property, `then` included, so returning it bare from an async function would wait forever
 * (see nativePush in lib/push.ts).
 */
let registered: { app: AppPlugin } | null = null;
async function nativeApp(): Promise<{ app: AppPlugin }> {
  if (registered) return registered;
  const { registerPlugin } = await import("@capacitor/core");
  registered ??= { app: registerPlugin<AppPlugin>("App") };
  return registered;
}

/** Closes the top-most open popup the way Escape would. Returns false when none is open. */
function closeOpenDialog(): boolean {
  const open = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).pop();
  if (!open) return false;
  const cancel = new Event("cancel", { cancelable: true });
  open.dispatchEvent(cancel);
  if (!cancel.defaultPrevented) open.close();
  return true;
}

export function ExitConfirm() {
  const { app_name } = useConfig();
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (!appPluginAvailable()) return;
    let handle: ListenerHandle | null = null;
    let cancelled = false;
    void nativeApp().then(async ({ app }) => {
      const h = await app.addListener("backButton", ({ canGoBack }) => {
        if (closeOpenDialog()) return;
        if (canGoBack) window.history.back();
        else setAsking(true);
      });
      if (cancelled) void h.remove();
      else handle = h;
    }).catch((err) => console.warn("Back button handler:", err));
    return () => {
      cancelled = true;
      void handle?.remove();
    };
  }, []);

  const exit = () => {
    setAsking(false);
    void nativeApp().then(({ app }) => app.exitApp());
  };

  return (
    <Dialog
      open={asking}
      onClose={() => setAsking(false)}
      title={`Exit ${app_name}`}
      footer={<><Button variant="ghost" onClick={() => setAsking(false)}>Cancel</Button><Button variant="primary" onClick={exit}>Exit</Button></>}
    >
      <p className="strong">Are you sure you want to exit?</p>
    </Dialog>
  );
}
