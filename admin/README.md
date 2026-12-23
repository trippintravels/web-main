# Trippin' Travels — admin app

The internal admin surface for **Trippin' Travels**, a travel and car-rental operator.
It's an **admin-only** app (no public writes): the team records bookings, payments, fleet
documents, expenses, and settles revenue between partners each month.

Everything derived — nets, pending amounts, statuses, expiry alerts, revenue, settlement
figures — is **computed on the frontend**; the database stores raw inputs only.

The public marketing site is a separate app in the same repo (see the [root
README](../README.md)).

## Stack and hosting

- **Frontend:** React + **Vite** (static build), served on its own subdomain.
- **Backend:** a Cloudflare **Worker** (in `../worker/`), with data in **D1** (SQLite) and
  files in **R2** (object storage).
- **Auth:** **Cloudflare Access** (Zero Trust, email one-time code) in front of the admin
  subdomain in production; a bearer token for local development.

## Architecture

The admin frontend uses a **"vanilla-JS-in-React"** pattern: React is only the mount
point — `App.jsx` renders a static shell and hands off to imperative DOM modules. There's
no CSS framework; the design system is plain CSS scoped to the app root.

```
admin/src/
├── app/            shell, client-side router, mount, session
├── pages/          one module per screen (dashboard, bookings, payments, …)
├── components/     shared UI (modal, sort control, icon set)
├── lib/            pure compute (dashboard math, settlement engine) — unit-tested
├── api/            fetch client (get/post/patch/del + file upload/fetch/delete)
├── pdf/            PDF generation (booking confirmations, settlement breakdowns)
├── design-system/  design tokens + motion
└── index.css       component styles (imports the design system)
```

Imports use the `@/` alias (mapped to `src/` in `vite.config.js` and `jsconfig.json`). The
pure logic in `lib/`, `api/` and `app/` is covered by **Vitest** unit tests (`npm test`).

## Screens

Dashboard, Partners, Cars, Drivers, Car bookings, Travel bookings, Payments, Expenses,
Settlements, and Enquiries (public enquiries forwarded from the marketing site's form).

## Develop and build

```bash
npm install
npm run dev        # Vite dev server (proxies /admin to the Worker)
npm test           # unit tests (Vitest)
npm run build      # → dist/
npm run preview    # serve the build locally
```

Local dev reads a `.env.local` (not committed) for the API base URL and the dev bearer
token (`VITE_API_BASE`, `VITE_ADMIN_TOKEN`).

Worker deployment and database migrations are handled from `../worker/` with `wrangler`.

## Internal docs

Detailed design philosophy, the money/settlement model, partner usage guides, and
architecture/status notes are kept **privately** in `docs-internal/` (gitignored, not part
of the public repo).
