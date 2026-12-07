# Admin Panel Boilerplate (Vue)

A starting point for admin dashboards and back offices. It has a Vue 3 + TypeScript single-page client on top of an Express + TypeScript JSON API, with PostgreSQL via Prisma 7. It ships with users, products and orders to manage, a dashboard with KPIs and charts, and production-grade auth and security.

![Dashboard](previews/dashboard-v2-desktop.png)

## Features

- **Dashboard**: KPIs for the last 30 days compared with the previous 30, 12-month revenue chart, top products, recent orders.
- **Users**: search, filter by role and status, paginate, create, edit and delete. Admins can't lock themselves out, and users with orders can't be deleted.
- **Products**: SKU and price validation, stock and status, a "sellable" filter. Products used in orders are archived, not deleted.
- **Orders**: server-side pricing, stock decremented inside a transaction, status changes with automatic restock on cancel, order details.
- **Auth**: JWT access token (15 min) plus a rotating, revocable refresh token, both in httpOnly cookies. Passwords are hashed with argon2id.
- **Security**:
  - Helmet with a strict CSP (`'self'` only, no inline scripts or styles).
  - Rate limits, backed by Redis when it's configured.
  - CSRF double-submit token plus a same-origin check.
  - Zod validation on every request, using schemas shared with the client.
- **Accessible UI**:
  - Semantic markup.
  - Keyboard support (Escape, focus management in dialogs and the mobile drawer).
  - Visible focus and labelled form errors.
  - Targets WCAG 2.2 AA.

## Tech stack

| Area | Tools |
| --- | --- |
| Client | Vue 3 (`<script setup>`), Vue Router, Pinia, VueUse, Vite, Tailwind CSS v4 |
| API | Express 5, TypeScript, Zod 4 |
| Database | PostgreSQL, Prisma 7 (driver adapter `@prisma/adapter-pg`) |
| Tests | Vitest, Testing Library, MSW |
| Hosting | Vercel (Git deploys) |

Fonts (Inter) and icons (Font Awesome) are bundled from npm, so the app loads nothing from CDNs.

## Getting started

Requirements: Node.js 22 and a local PostgreSQL database.

1. Install dependencies (this also generates the Prisma client):

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env` and fill it in. Each variable is described in the file. Locally you need `DATABASE_URL`, `DIRECT_URL` (same value) and `JWT_SECRET` (at least 32 characters). Set `DEMO_LOGIN=true` to show the demo sign-in button.

3. Create the tables and load the sample data:

   ```bash
   npm run db:migrate
   npm run db:seed
   ```

   The seed wipes the data and creates 22 users, 15 products and 150 orders. The admin login is `admin@example.com` / `admin123`, for local use only.

4. Start the API and the client:

   ```bash
   npm run dev
   ```

   Open http://localhost:5173. Vite proxies `/api` to the API on port 3000.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | API (watch mode, :3000) and Vite dev server (:5173) together |
| `npm run build` | Builds the client into `public/` and the API into `dist/` |
| `npm start` | Runs the built app on :3000, serving the client with the real CSP |
| `npm run typecheck` | `tsc` for the API, `vue-tsc` for the client |
| `npm run lint` | ESLint, including Vue rules |
| `npm test` | Vitest: server tests (node) and client tests (jsdom) |
| `npm run db:migrate` | `prisma migrate dev` |
| `npm run db:seed` | Resets the database to the sample data |

## Project structure

```text
client/          Vue app (Vite root), built into public/
  src/api/         fetch wrapper: CSRF header, token refresh, errors
  src/components/  shared UI: dialogs, toasts, badges, pagination, form fields
  src/composables/ list queries, form errors, confirm dialog
  src/layouts/     app shell (sidebar, header)
  src/pages/       login, dashboard, users, products, orders
  src/stores/      session and toast stores (Pinia)
src/             Express API
  auth/            login, refresh, logout, middleware, tokens
  users/ products/ orders/ stats/   route modules
  lib/             security (helmet, rate limits, CSRF), HTTP helpers
  shared/          Zod schemas and response types used by API and client
prisma/          schema, migrations, seed
tests/           server tests
previews/        screenshots
```

## Deployment

The app deploys to Vercel from Git: a branch push creates a Preview, and a merge to `main` releases to production.

- **Build**: `vercel-build` runs `prisma migrate deploy` for production only, then `npm run build`.
- **Serving**: the Express function serves `public/` (hashed `/assets/*` cached for a year, `index.html` always fetched fresh), and `vercel.json` rewrites page URLs to `index.html` and repeats the security headers.
- **Environment variables**: use separate databases, Redis and `JWT_SECRET` for Production and Preview. See `.env.example`.

## Screenshots

| Sign-in | Users | Orders |
| --- | --- | --- |
| ![Sign-in](previews/index-v2-desktop.png) | ![Users](previews/users-desktop.png) | ![Orders](previews/orders-desktop.png) |

## License

Private. All rights reserved.
