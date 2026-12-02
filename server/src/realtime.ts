// Live updates over WebSocket (path /ws). Today it carries one event: the storefront theme.
//
// Fan-out across Cloud Run instances: a change is published with Postgres NOTIFY on the
// `partpilot_events` channel; every instance LISTENs on one dedicated connection and forwards the
// event to its own sockets. NOTIFY inside a request transaction is only delivered on COMMIT, so a
// rolled-back change is never announced. If the listener is down (e.g. a pooler that does not
// support LISTEN), events are still delivered to this instance's own sockets.
//
// The socket is one-way (server -> browser) and carries only public data, so it needs no login.
// Cross-site pages are still refused by checking Origin against Host.

import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import type pg from "pg";
import { WebSocket, WebSocketServer } from "ws";
import type { Database, Db } from "./db.js";
import { type ThemeSettings, getTheme } from "./services/theme.js";

export const WS_PATH = "/ws";
const CHANNEL = "partpilot_events";
const MAX_CLIENTS = 5000;
const HEARTBEAT_MS = 30_000;
const RELISTEN_MS = 5_000;

export type RealtimeEvent = { type: "theme"; theme: ThemeSettings };

let wss: WebSocketServer | null = null;
let listening = false;

function sendAll(event: RealtimeEvent): void {
  if (!wss) return;
  const message = JSON.stringify(event);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) client.send(message);
  }
}

/** Announce an event to every connected browser on every instance. */
export async function publish(db: Db, event: RealtimeEvent): Promise<void> {
  await db.query("SELECT pg_notify(?, ?)", [CHANNEL, JSON.stringify(event)]);
  if (!listening) sendAll(event);
}

function isEvent(value: unknown): value is RealtimeEvent {
  return typeof value === "object" && value !== null && (value as { type?: unknown }).type === "theme"
    && typeof (value as { theme?: unknown }).theme === "object" && (value as { theme?: unknown }).theme !== null;
}

function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients send no Origin; the data is public anyway
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

function reject(socket: Duplex, status: string): void {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

/** Keep one connection LISTENing; reconnect after errors. Returns a stop function. */
function startListener(database: Database): () => void {
  let client: pg.PoolClient | null = null;
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;

  const retry = () => {
    listening = false;
    if (!stopped && !timer) timer = setTimeout(() => { timer = null; void connect(); }, RELISTEN_MS);
  };

  const connect = async () => {
    try {
      const c = await database.pool.connect();
      client = c;
      c.on("notification", (msg) => {
        if (msg.channel !== CHANNEL || !msg.payload) return;
        try {
          const event: unknown = JSON.parse(msg.payload);
          if (isEvent(event)) sendAll(event);
        } catch { /* ignore malformed payloads */ }
      });
      c.on("error", (err) => {
        console.error("realtime listener error", err.message);
        c.release(err);
        if (client === c) client = null;
        retry();
      });
      await c.query(`LISTEN ${CHANNEL}`);
      listening = true;
    } catch (err) {
      console.error("realtime listener unavailable; events stay on this instance:", (err as Error).message);
      if (client) { client.release(err as Error); client = null; }
      retry();
    }
  };

  void connect();
  return () => {
    stopped = true;
    listening = false;
    if (timer) clearTimeout(timer);
    if (client) {
      const c = client;
      client = null;
      c.query(`UNLISTEN ${CHANNEL}`).catch(() => undefined).finally(() => c.release());
    }
  };
}

/** Attach the WebSocket endpoint to the HTTP server. Returns a shutdown function. */
export function attachRealtime(server: Server, database: Database): () => void {
  const socketServer = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  wss = socketServer;
  const alive = new WeakMap<WebSocket, boolean>();

  server.on("upgrade", (req, socket, head) => {
    const path = (req.url ?? "").split("?")[0];
    if (path !== WS_PATH) return reject(socket, "404 Not Found");
    if (!sameOrigin(req)) return reject(socket, "403 Forbidden");
    if (socketServer.clients.size >= MAX_CLIENTS) return reject(socket, "503 Service Unavailable");
    socketServer.handleUpgrade(req, socket, head, (ws) => socketServer.emit("connection", ws, req));
  });

  socketServer.on("connection", (ws) => {
    alive.set(ws, true);
    ws.on("pong", () => alive.set(ws, true));
    ws.on("message", () => undefined); // one-way channel: client messages are ignored
    ws.on("error", () => ws.terminate());
    // Send the current state so a (re)connecting client catches anything it missed.
    getTheme(database.reader())
      .then((theme) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "theme", theme })); })
      .catch(() => undefined);
  });

  // Drop connections that stopped answering (sleeping laptops, dropped mobile networks).
  const heartbeat = setInterval(() => {
    for (const ws of socketServer.clients) {
      if (!alive.get(ws)) { ws.terminate(); continue; }
      alive.set(ws, false);
      ws.ping();
    }
  }, HEARTBEAT_MS);

  const stopListener = startListener(database);

  return () => {
    clearInterval(heartbeat);
    stopListener();
    for (const ws of socketServer.clients) ws.close(1001, "Server shutting down");
    socketServer.close();
    if (wss === socketServer) wss = null;
  };
}
