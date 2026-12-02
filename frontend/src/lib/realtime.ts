// Live updates from the server over a WebSocket at /ws (one-way: server -> browser).
// Reconnects with capped, jittered backoff, and immediately when the tab becomes visible or the
// network comes back. The server sends the current state on every (re)connect, so nothing is
// missed while offline.

export type RealtimeEvent = { type: "theme"; theme: unknown }; // theme is validated by normalizeTheme

const MIN_DELAY = 1_000;
const MAX_DELAY = 30_000;

export function connectRealtime(onEvent: (event: RealtimeEvent) => void): () => void {
  if (typeof WebSocket === "undefined") return () => undefined;
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
  let socket: WebSocket | null = null;
  let delay = MIN_DELAY;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const open = () => {
    if (stopped || socket) return;
    if (timer) { clearTimeout(timer); timer = null; }
    const ws = new WebSocket(url);
    socket = ws;
    ws.onopen = () => { delay = MIN_DELAY; };
    ws.onmessage = (msg) => {
      try {
        const data: unknown = JSON.parse(String(msg.data));
        if (data && typeof data === "object" && (data as RealtimeEvent).type === "theme") {
          onEvent(data as RealtimeEvent);
        }
      } catch { /* ignore malformed messages */ }
    };
    ws.onclose = () => {
      if (socket === ws) socket = null;
      if (stopped) return;
      const wait = Math.min(delay, MAX_DELAY) * (0.75 + Math.random() * 0.5);
      delay = Math.min(delay * 2, MAX_DELAY);
      timer = setTimeout(() => { timer = null; open(); }, wait);
    };
  };

  const wake = () => { if (document.visibilityState === "visible" && !socket) { delay = MIN_DELAY; open(); } };
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);
  open();

  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("online", wake);
    if (timer) clearTimeout(timer);
    socket?.close();
    socket = null;
  };
}
