// Application factory. main.ts starts it for real; tests call createApp(settings).

import fs from "node:fs";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import express from "express";
import { type Settings, isProduction, loadSettings } from "./config.js";
import { Database } from "./db.js";
import { type AppState, api, errorBody } from "./http.js";
import { cookies, requestContext, securityHeaders } from "./security/middleware.js";
import { firebaseVerifier } from "./security/google.js";
import { RateLimiter } from "./security/ratelimit.js";
import { sweep } from "./jobs.js";
import { DEFAULT_THEME, getTheme } from "./services/theme.js";
import { getSettings } from "./services/commerce.js";
import { ensureMasterData } from "./services/master_data.js";
import { configureStorage, mediaOrigin } from "./services/storage.js";
import { kickOutboxIfDirty } from "./services/notify.js";
import { paymentGateway } from "./services/payments.js";
import { handleRazorpayEvent } from "./services/razorpay_webhook.js";
import { type CourierWebhook, handleCourierWebhook } from "./services/shipping.js";
import "./api/index.js"; // registers every route on `api`

export interface App {
  express: express.Express;
  state: AppState;
}

export async function createApp(settings: Settings = loadSettings(), database?: Database): Promise<App> {
  const db = database ?? new Database(settings.databaseUrl, settings.dbPoolMax, settings.dbSsl);
  await db.migrate();
  // Add any makes, models, variants, categories and brands the bundled India catalogue has and the
  // database lacks (once per catalogue version). A problem here must not keep the site from starting.
  try {
    const added = await ensureMasterData(db);
    if (added && settings.env !== "test") {
      console.log(`Catalogue updated: +${added.makes} makes, +${added.models} models, +${added.variants} variants, +${added.categories} categories, +${added.brands} brands`);
    }
  } catch (err) {
    console.error("Catalogue update failed (the site starts anyway; run `npm run catalog-sync` to retry)", err);
  }
  configureStorage(settings);
  fs.mkdirSync(settings.uploadDir, { recursive: true });
  const state: AppState = { settings, database: db, limiter: new RateLimiter(settings.rateLimitEnabled),
    google: settings.googleProjectId ? firebaseVerifier(settings.googleProjectId) : null,
  };

  const app = express();
  app.disable("x-powered-by");
  app.set("etag", false);
  if (settings.trustProxy) app.set("trust proxy", true);
  app.use(requestContext(settings.env !== "test"));
  app.use(securityHeaders(isProduction(settings), mediaOrigin(settings)));
  app.use(cookies());

  app.get("/api/health", async (_req, res) => {
    await db.reader().scalar("SELECT 1");
    res.json({ status: "ok", app: settings.appName });
  });
  app.get("/api/config", async (_req, res) => {
    // A theme lookup failure must never break the storefront: fall back to the default palette.
    const theme = await getTheme(db.reader()).catch(() => DEFAULT_THEME);
    // Shop rules the storefront quotes (returns, free delivery); fall back to the configured defaults.
    const rules = await getSettings(db.reader(), settings).catch(() => null);
    res.set("Cache-Control", "no-cache");
    res.json({
      data: {
        app_name: settings.appName,
        demo_mode: settings.demoMode,
        payments_test_mode: settings.paymentsTestMode,
        max_addresses: settings.maxAddresses,
        google_sign_in: state.google !== null,
        return_window_days: rules?.return_window_days ?? settings.returnWindowDays,
        free_shipping_threshold_paise: rules?.free_shipping_threshold_paise ?? settings.freeShippingThresholdPaise,
        theme,
      },
    });
  });

  // A scheduler (e.g. Google Cloud Scheduler) can call this with "Authorization: Bearer $CRON_SECRET"
  // when instances may scale to zero and the in-process janitor timer cannot be relied on.
  // Disabled when the secret is unset.
  app.get("/api/cron/janitor", async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
      res.status(404).json(errorBody("not_found", "This API endpoint doesn't exist."));
      return;
    }
    await sweep(db);
    res.json({ status: "ok" });
  });

  // Shiprocket tracking webhook (Shiprocket -> Settings -> API -> Webhooks). Shiprocket refuses URLs
  // containing words like "shiprocket", hence the neutral path. It sends the token we gave it in the
  // x-api-key header; without SHIPROCKET_WEBHOOK_TOKEN set the endpoint doesn't exist.
  app.post("/api/webhooks/courier-tracking", express.json({ limit: "256kb" }), async (req, res) => {
    const token = process.env.SHIPROCKET_WEBHOOK_TOKEN?.trim();
    if (!token || !safeEqual(String(req.get("x-api-key") ?? ""), token)) {
      res.status(404).json(errorBody("not_found", "This API endpoint doesn't exist."));
      return;
    }
    try {
      const outcome = await handleCourierWebhook(db, (req.body ?? {}) as CourierWebhook);
      kickOutboxIfDirty(); // "out for delivery" / "delivered" pushes
      res.json({ status: outcome });
    } catch (err) {
      console.error("courier webhook failed", err);
      res.status(500).json(errorBody("server_error", "Couldn't process the update."));
    }
  });

  // Razorpay webhooks. Needs the raw body for the signature, so it lives outside the JSON API router.
  // Unknown or unsigned calls get 400; a processing error gets 500 so Razorpay retries later.
  app.post("/api/webhooks/razorpay", express.raw({ type: () => true, limit: "512kb" }), async (req, res) => {
    const gateway = paymentGateway();
    const signature = req.get("x-razorpay-signature") ?? "";
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!gateway || !raw.length || !gateway.webhookSignatureValid(raw, signature)) {
      res.status(400).json(errorBody("bad_signature", "Invalid webhook signature."));
      return;
    }
    let event: unknown;
    try {
      event = JSON.parse(raw.toString("utf8"));
    } catch {
      res.status(400).json(errorBody("bad_request", "Invalid JSON."));
      return;
    }
    try {
      const outcome = await handleRazorpayEvent(db, gateway, event as Parameters<typeof handleRazorpayEvent>[2]);
      kickOutboxIfDirty(); // an order paid here may have queued "new order" pushes
      res.json({ status: "ok", outcome });
    } catch (err) {
      console.error("razorpay webhook failed", err);
      res.status(500).json(errorBody("internal_error", "Webhook processing failed."));
    }
  });

  const router = express.Router({ caseSensitive: true, strict: true });
  api.mount(router, state);
  app.use(router);

  app.all("/api/{*rest}", (_req, res) => {
    res.status(404).json(errorBody("not_found", "This API endpoint doesn't exist."));
  });

  app.use(
    "/media",
    express.static(settings.uploadDir, {
      index: false,
      fallthrough: false,
      setHeaders: (res) => res.setHeader("cache-control", "public, max-age=86400"),
    }),
  );

  const dist = settings.frontendDist;
  if (fs.existsSync(path.join(dist, "assets"))) {
    app.use(
      "/assets",
      express.static(path.join(dist, "assets"), {
        index: false,
        fallthrough: false,
        setHeaders: (res) => res.setHeader("cache-control", "public, max-age=31536000, immutable"),
      }),
    );
  }

  // SPA: only real files from the dist root (favicon etc.); everything else is a client-side route.
  app.get("/{*path}", (req, res) => {
    const index = path.join(dist, "index.html");
    if (!fs.existsSync(index)) {
      res.status(503).type("text/plain").send("Frontend not built. Run `npm run build` in frontend/.");
      return;
    }
    const name = req.path.replace(/^\//, "");
    if (name && !name.includes("/")) {
      const candidate = path.resolve(dist, name);
      if (path.dirname(candidate) === path.resolve(dist) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        // A service worker must be re-checked on every visit so push fixes reach browsers promptly.
        res.setHeader("cache-control", name.endsWith("-sw.js") ? "no-cache" : "public, max-age=3600");
        res.sendFile(candidate);
        return;
      }
    }
    res.setHeader("cache-control", "no-cache");
    res.sendFile(index);
  });

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err?.type === "entity.too.large" || err?.status === 413) {
      res.status(413).json(errorBody("payload_too_large", "Request is too large."));
      return;
    }
    if (err?.status === 404 || err?.statusCode === 404) {
      res.status(404).json(errorBody("not_found", "Not found."));
      return;
    }
    const rid = res.locals.requestId as string | undefined;
    console.error(`unhandled error rid=${rid}`, err);
    res.status(500).json(errorBody("internal_error", "Something went wrong on our side. Please try again.", undefined, rid));
  });

  return { express: app, state };
}

/** Constant-time string compare for shared secrets. */
function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
