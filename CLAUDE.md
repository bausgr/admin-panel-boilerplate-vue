# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A boilerplate admin dashboard: an Express + TypeScript JSON API (`src/`, `/api/*`) and a Vue 3 + TypeScript single-page client (`client/`, built by Vite into `public/`). Data (users, products, orders) lives in a local PostgreSQL database via Prisma 7. Git: public GitHub repo (`bausgr/admin-panel-boilerplate-vue`), branches + PRs only; everything committed, history included, is published. Helmet, rate limiting (Redis store when `REDIS_URL` is set) and CSRF are in `src/lib/security.ts` (see Auth). Deployed on Vercel (see Deploy).

## Commands

- `npm run dev`: API (tsx watch, :3000, `PORT` overrides) and Vite dev server (http://localhost:5173, proxies `/api` to `localhost:${API_PORT:-3000}` keeping the browser's Host so the CSRF same-origin check passes) via `concurrently`. Open :5173. `dev:api` / `dev:client` run one side.
- `npm run build` (`vite build` into `public/`, then `tsc` into `dist/`) then `npm start`: the API serves the built client on :3000 with the real CSP.
- `npm run typecheck` (`tsc` + `vue-tsc -p client`), `npm run lint` (ESLint incl. `eslint-plugin-vue`), `npm test` (Vitest projects in `vitest.config.ts`: `server` = `tests/` in node, `client` = `client/src/**/*.test.ts` in jsdom).
- Server tests never touch the database: token helpers, `src/lib/http.ts`, security headers/CSRF/rate limiting (`tests/security.test.ts`), and HTTP routing/SPA fallback/auth guard/validation via `createApp({ publicDir })` from `src/create-app.ts` (`src/server.ts` default-exports the app for Vercel and listens only when `VERCEL` is unset). DB-backed integration tests would need a separate test database (not set up yet).
- Client tests: `@testing-library/vue` + `@testing-library/user-event` + MSW (`client/src/test/`: `setup.ts` polyfills `<dialog>` showModal/close and makes relative fetch URLs absolute, `server.ts` the MSW server, `render.ts` `renderApp(path)` mounts the whole app with a memory router, `fixtures.ts`). Test what the user sees; no `setTimeout`, use `findBy*`/`waitFor`.
- `npm run db:generate` (also runs on `postinstall`), `npm run db:migrate` (`prisma migrate dev`), `npm run db:seed` (wipes and recreates dummy data; refuses a non-local database host unless `ALLOW_REMOTE_SEED=true`, and prints the target host). Ask Chris before any migrate/db command.

## Database

- Local PostgreSQL 18, database `admin_panel`. Chris maintains `.env` (`DATABASE_URL`, `DIRECT_URL` for migrations; same value locally). Runtime uses `DATABASE_URL_POOLED || DATABASE_URL` (`src/db.ts`), migrations `DIRECT_URL || DATABASE_URL` (`prisma.config.ts`), matching the Prisma Postgres Vercel integration (there `DATABASE_URL` is direct, `DATABASE_URL_POOLED` pooled). Never read it; `.env.example` holds names only.
- Prisma 7: `prisma/schema.prisma` (User, RefreshToken, Product, Order, OrderItem), `prisma.config.ts` (direct URL, seed command), migrations in `prisma/migrations/`. The `prisma-client` generator writes to `src/generated/prisma` (gitignored, ESM, `.js` import extensions); import from `./generated/prisma/client.js`.
- `prisma/seed.ts`: deterministic dummy data (22 users with join dates over the past year, 15 products, 150 orders weighted toward recent months; seeded orders are `#3200`+ and don't touch stock). Admin login `admin@example.com` / `admin123` (argon2id via `@node-rs/argon2`; the `argon2` package needs C++ build tools that are not installed). Customers and staff have no password.

## Layout

- `src/create-app.ts` (`createApp()`) + `src/server.ts` (the only Vercel entry point: Vercel treats any `src/app|index|server.ts` importing express as one, so keep that name free): Express app (JSON body, cookie-parser; body-parser 4xx errors answer 400 JSON). `GET /api/health`; routers under `/api/auth|users|products|orders|stats`; unknown `/api/*` → JSON 404; then `/assets` static (hashed names, `immutable`, 1 year), root static and the SPA fallback (HTML GETs outside `/assets/` get `public/index.html` with `Cache-Control: no-cache` and no ETag/Last-Modified); JSON 500 error handler. This runs on Vercel too (the Express function serves `public/`, not the CDN), and `vercel.json` has the same rewrite. Never give `index.html` an ETag/Last-Modified: on Vercel every file has the same mtime (2018-10-20) and every build's `index.html` the same size, so validators matched across deployments and browsers kept loading deleted bundles (blank page).
- `src/shared/` (zod only, no Node/Prisma imports, used by server and client through the `@shared` alias): `schemas.ts` (request schemas: login, user/product/order create + update, status enums, `blankToUndefined`, `fieldErrorsOf()`) and `api-types.ts` (response shapes; keep in step with the `select`s in the routes). Zod 4 note: `.partial()` keeps `.default()`s, so PATCH schemas are built from defaults-free bases (`userFields`, `productFields`).
- `legacy/`: the original (pre-v2) pages, gitignored, kept for comparison only. Not served.

## Vue client (`client/`)

Client conventions, the `api()` client and styling rules live in `client/CLAUDE.md` (loaded when working under `client/`).

- Every API call goes through `api()` in `client/src/api/client.ts`, or data-changing requests get 403.
- The demo login button only shows when `GET /api/auth/demo` answers: `demoLoginEnabled()`, opt-in `DEMO_LOGIN=true` locally and on Preview, never in production; on Vercel only `VERCEL_ENV=preview` enables it, since every Vercel deployment runs with `NODE_ENV=production`.
- `ProductFormDialog` edits PATCH only the changed fields, so stock moved by orders isn't overwritten. Forms validate with the shared schema before submitting; the server validates again.
- Text interpolation escapes API values; never use `v-html`. Never put a static `style="..."` attribute in a template (the CSP blocks it); use classes or `:style` bindings (set through the CSSOM, which the CSP allows).

## Auth

- `src/auth/routes.ts`: `POST /login` (Zod-validated; only ACTIVE ADMIN users; same error for every failure), `POST /refresh` (rotates the refresh token; reuse of a revoked token revokes all of that user's tokens, except within 30 s of its rotation (`ROTATION_GRACE_MS`), which is another tab refreshing at the same time: that answers 401 and leaves the cookies alone, and `api()` retries the request once with them), `POST /logout` (revokes), `GET /me`.
- `src/auth/tokens.ts`: access token = HS256 JWT (`JWT_SECRET`), 15 min, cookie `access_token` (path `/`). Refresh token = random 32 bytes, stored as SHA-256 in `RefreshToken`, cookie `refresh_token` (path `/api/auth`), 7 days or 30 with "remember me" (session cookie without it). Cookies are httpOnly, SameSite=Lax, Secure in production.
- `src/auth/middleware.ts`: `requireAuth` (verifies the JWT, then loads the user from the DB so deactivation/role changes apply immediately; sets `req.user`) and `requireAdmin`. Put both on every data API route.
- Refresh rotation revokes with a conditional `updateMany`, so of two concurrent refreshes only one rotates (the loser gets 401 without revoking anything); login always runs argon2 (dummy hash for unknown emails). JWT has issuer/audience; `JWT_SECRET` must be ≥32 chars. The seed refuses to run with `NODE_ENV=production`.
- Known limits: the client's routes are only guarded client-side; all real data must come from protected API routes. The demo endpoint exposes the seeded admin login (local dev and Preview only).
- `src/lib/security.ts`, wired in `createApp()` in this order: `securityHeaders()` (helmet; CSP is `'self'` only for scripts, styles and fonts: no CDNs, no `'unsafe-inline'`; `upgrade-insecure-requests` only in production), limiters (`/api` 300/min, login 10 per 15 min, refresh 30/min; JSON 429), `Cache-Control: no-store` on `/api`, then body parser and cookie-parser, `issueCsrfCookie` (readable `csrf_token` cookie, 43-char base64url, on every response including static pages; a cookie in any other format is replaced), and `csrfProtection` on `/api`: POST/PATCH/PUT/DELETE need an `X-CSRF-Token` header equal to the cookie plus a same-origin `Origin` / `Sec-Fetch-Site` (403 otherwise). Limiters run before body parsing and the CSRF check on purpose, so malformed and forged requests are counted. Tests must use a 43-char token. The CSP blocks inline event-handler attributes (`onclick=`, `onsubmit=` ...; helmet's `script-src-attr 'none'`): use Vue event bindings.
- Browser side: the CSRF header is added by `api()` in `client/src/api/client.ts`.
- Rate limits: `createLimiter({ name, ... })` uses `rate-limit-redis` over one shared node-redis client when `REDIS_URL` (or `KV_URL`) is set, keys prefixed `rl:<name>:`; without it the in-memory store (local/tests), and startup throws when `NODE_ENV=production` or `VERCEL` is set, unless `RATE_LIMIT_STORE=memory` opts out explicitly (logs a warning; per-instance limits that reset on cold starts; the current private demo deployment uses this, real client deployments should use Redis). The client fails fast (no offline queue, 2 s connect/command timeouts, gives up reconnecting after 3 tries). Redis errors fail closed (500). `trust proxy` is 1 only when `VERCEL` is set (Vercel overwrites X-Forwarded-For); off elsewhere.

## Deploy (Vercel)

- Vercel project `admin-panel-boilerplate-vue` (team "Chris Vasdaris' projects"). It uses the existing Prisma Postgres databases `admin-panel-production` (Production only) and `admin-panel-preview` (Preview only), both `fra1`, created for the older `admin-panel-boilerplate` project (same schema and migrations; that project is paused once this one is live, so only one app writes to them). They are already migrated and seeded: don't re-seed.
- Git-only deploys from the GitHub repo; Express zero-config picks up `src/server.ts`. `vercel.json` pins `"framework": "express"` (the dashboard auto-detects Vite/Vue and once saved "Container"). `vercel.json` rewrites page URLs (everything except `/api/` and `/assets/`) to `/index.html` for the SPA and repeats helmet's headers (a test keeps its CSP equal to helmet's). If you change the CSP in `security.ts`, update `vercel.json` too. Confirmed on Production: the Express function, not the CDN, serves the build-generated `public/` (responses carry the `csrf_token` cookie).
- Build: `vercel-build` runs `prisma migrate deploy` only when `VERCEL_ENV=production`, then `npm run build` (Vite + `tsc`). Preview databases are migrated/seeded by Chris from his machine.
- Env vars (dashboard, secret): Prisma Postgres (separate databases for Production and Preview), Upstash Redis (`REDIS_URL`) or `RATE_LIMIT_STORE=memory` (current demo), `JWT_SECRET` per environment, `DEMO_LOGIN=true` on Preview only.

## Styling conventions

- Front-end assets, theme and palette: see `client/CLAUDE.md`.
- Copyright/sample dates are 2026.
