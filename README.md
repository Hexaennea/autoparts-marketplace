# Partzit — auto parts marketplace

> The product is called **Partzit**. Internal names (the `PARTPILOT_*` settings, database names, the Android app ID and the demo e-mail addresses) keep the earlier working name on purpose, so nothing that is already deployed has to be re-created. The name shown in messages and invoices comes from `PARTPILOT_APP_NAME`.

A multi-seller marketplace built only for **car spare parts**. Buyers pick their car once (make → model → year → variant) and every part says plainly whether it fits. Sellers list parts against exact vehicle variants. Admins verify sellers, review listings and settle payouts.

```
 Buyer storefront ─┐
 Seller portal ────┼──▶  one web app (React + TypeScript)  ──▶  /api  (Node.js · Express · TypeScript)  ──▶  PostgreSQL
 Admin portal ─────┘
```

---

## ✦ What's inside

| Area | Highlights |
|---|---|
| **Buyer** | Car selector + saved garage · fitment-aware search with a **FITS** stamp on every result · part-number search (OEM & cross-references, any formatting) · "swift brake pads" understands the car in the query · filters & facets · product page with compatibility table and part label · cart split by seller · checkout (COD + online) · order tracking per shipment · cancel / wrong-fit returns · verified reviews · wishlist · **Find the part on your car** — a see-through car with a pin for each of the 18 systems, and a numbered part sheet for each (drawing ⇄ realistic view, tick parts and add them to the cart) |
| **Seller** | KYC onboarding (GSTIN checksum, PAN ↔ GSTIN match, IFSC) · dashboard · listing editor with **fitment picker** · photo upload · inline price/stock edits · CSV bulk import with row-level errors · pack → ship → deliver · packing slip with barcodes · earnings and payouts (commission + 1 % TCS shown per order) |
| **Admin** | Marketplace KPIs · seller verification · listing moderation (duplicate part-number check) · vehicle / category / brand master data · orders and shipment overrides · user suspension · payout settlement · runtime commission & shipping settings · full audit log |
| **Platform** | Server-side sessions + CSRF · role and ownership checks on every endpoint · rate limits & account lockout · strict CSP and security headers · stock reserved atomically (no overselling) · idempotent checkout · re-encoded image uploads · structured access logs with request IDs |

---

## ✦ Quick start

**Needs:** Node 22+, PostgreSQL 17 (`winget install -e --id PostgreSQL.PostgreSQL.17` on Windows).

1. Create a database and a login role for the app (once), e.g. role `partpilot` owning databases `partpilot` and `partpilot_test`. Give the role `CREATEDB` if you want to run the tests (they copy a template database per test).
2. Copy `server/.env.example` to `server/.env` and set `DATABASE_URL` / `TEST_DATABASE_URL`.

### Using Supabase instead of local PostgreSQL

Copy `server/supabase.env.example` to `server/.env` and fill in `DATABASE_URL` (Supabase → Connect → **Session pooler** URI) and `PARTPILOT_SECRET_KEY`. TLS turns on automatically for Supabase hosts. Migration `0003_supabase_lockdown.sql` removes the Data API roles' (`anon`, `authenticated`) access to every table; you can also switch the Data API off in Supabase (Project Settings → Data API). The database needs only the connection string. Tests still run on local PostgreSQL.

**Product photos in Supabase Storage (optional):** create a public bucket `media`, then set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (secret / service_role key, server only) in `server/.env`. New uploads go to the bucket and image URLs point at it; run `npm run push-media` (in `server/`) once to copy photos already on disk. Leave both empty to keep photos on local disk.

### Windows (one command)

Double-click **`start-windows.cmd`** in the project folder, or run `.\start-windows.ps1` in PowerShell.
It installs the Node packages, builds the UI, applies migrations, adds the demo data if the database is empty and opens http://localhost:8000.
Use `.\start-windows.ps1 -Reset` for a fresh demo database, or `-Port 8080` for another port.

### macOS / Linux

```bash
make install        # server + frontend (npm)
make seed           # demo database: 78 listings, 4 sellers, 19 orders + the full Indian vehicle catalogue
make dev            # builds the UI and serves everything on http://localhost:8000
```

### Demo accounts

| Role | Email | Password |
|---|---|---|
| Shopper | `priya@partpilot.test` | `Demo@12345` |
| Seller (verified) | `lakshmi.autospares@partpilot.test` | `Demo@12345` |
| Seller (awaiting KYC) | `bengaluru.carcare@partpilot.test` | `Demo@12345` |
| Admin | `admin@partpilot.test` | `Admin@12345` |
| Mechanic, Tier 2 (sign in at `/mechanic`) | `ravi.garage@partpilot.test` | `Demo@12345` |
| Mechanic, Tier 1 | `imran.motors@partpilot.test` | `Demo@12345` |
| Mechanic, waiting for approval | `newstar.garage@partpilot.test` | `Demo@12345` |

The sign-in page has one-click buttons for these while `PARTPILOT_DEMO_MODE` is on.

> ⚠️ **All sellers, part numbers, prices, buyers, orders and reviews are synthetic demo data.** The vehicle catalogue (43 makes, about 380 models and 1,350 engine / fuel / gearbox variants from the 1970s to today), the 18 part groups and the brand list ship with the code and are added to any database automatically — see "Indian catalogue" in [`docs/RELEASE-NOTES.md`](docs/RELEASE-NOTES.md). Check it against your own sources before launch. Replace before launch — see [`docs/LAUNCH-CHECKLIST.md`](docs/LAUNCH-CHECKLIST.md).

---

## ✦ Commands

| Command | Does |
|---|---|
| `make test-api` | 74 server tests (node:test, real PostgreSQL): auth, CSRF, RBAC/IDOR, search, checkout, concurrency, payments, fulfilment, payouts, uploads, CSV import |
| `make test-web` | Frontend unit tests (money formatting, barcode encoder) |
| `make e2e` | 14 browser journeys (buyer, mechanic, seller, admin, mobile) on a freshly seeded server |
| `make lint` | TypeScript strict (server + frontend) |
| `make check` | Everything CI runs |
| `make docker` | Production image (non-root, health-checked) |

---

## ✦ Project layout

```
server/
  src/
    main.ts            entry point (HTTP server + background janitor)
    app.ts             app factory, static + SPA serving
    http.ts            endpoint wrapper: auth → CSRF → roles → rate limit → validation → transaction
    config.ts          settings from environment (server/.env)
    db.ts              PostgreSQL pool, migrations, transactions
    migrations/        versioned SQL
    security/          passwords (scrypt), sessions, rate limiter, headers middleware
    services/          catalog, search (tsvector + trigram), commerce (pricing, state machine, payments), listings, media, CSV
    api/               auth · account · catalog · cart · orders · seller · admin
    seed.ts            demo data (refuses to run in production)
    cli.ts             migrate · seed · catalog-sync · create-admin · purge-sessions · expire-unpaid
    catalog/           the Indian vehicle list, part groups and brands that ship with the code
  tests/               node:test suite
frontend/
  src/
    lib/               API client, router, data hooks, formatting, Code 128 barcode
    state/             session, my car, cart, toasts
    ui/                design-system components (core, commerce, vehicle selector, chart)
    layouts/           storefront + portal shells
    pages/store|seller|admin|mechanic
    styles/            tokens.css → base → components → store / portal → motion → partsheet → i18n
    ui/partglyphs.ts   the 176 part drawings; lib/partsheets.ts the 18 part sheets ("Find the part on your car", /parts)
    i18n/              Hindi and Tamil word lists (hi.ts, ta.ts) and the translator; `npm run i18n` lists untranslated text
  build.mjs            esbuild production build
e2e/                   Playwright journeys + screenshot script
docs/                  architecture, security, API reference, ADRs, launch checklist
```

---

## ✦ Documentation

- [Architecture](docs/ARCHITECTURE.md) — data model, request pipeline, search, order lifecycle
- [Security](docs/SECURITY.md) — threat model and every control in place
- [API reference](docs/API.md) — all 90 endpoints with auth and rate limits
- [Design system](DESIGN.md) — tokens, components and the "showroom" visual language
- [Decisions](docs/adr/) — why these choices were made
- [Launch checklist](docs/LAUNCH-CHECKLIST.md) — what to finish before real customers
