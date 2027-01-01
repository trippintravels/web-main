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
├── app/            shell, URL client-side router, mount, session, theme (light/dark)
├── pages/          one module per screen (dashboard, bookings, payments, …)
├── components/     shared UI (modal, sort control, date picker, icon set)
├── lib/            pure compute (dashboard math, settlement engine, audit formatting, Excel export + global export + styled .xlsx writer) — unit-tested
├── api/            fetch client (get/post/patch/del + file upload/fetch/delete)
├── export/         the Excel (.xlsx) export drawer flow shared by the list screens
├── pdf/            PDF generation (booking confirmations, settlement breakdowns)
├── design-system/  design tokens + motion
└── index.css       component styles (imports the design system)
```

Imports use the `@/` alias (mapped to `src/` in `vite.config.js` and `jsconfig.json`). The
pure logic in `lib/`, `api/` and `app/` is covered by **Vitest** unit tests (`npm test`).

## Screens

Dashboard, Partners, Cars, Drivers, Car bookings, Travel bookings, Payments, Travellers
(a customer registry directory), Expenses, Settlements, How money flows (a read-only
explainer + settlement simulator), and Enquiries (public enquiries forwarded from the
marketing site's form). A **Developer's Console** (at `/developers-console`, reached from
the top-bar account menu, not the sidebar) holds two tabs: an **Audit log** of every
mutating action, and a **Global Export** that builds one multi-sheet Excel workbook across
the admin (a period-scoped finance statement with a summary cover sheet, plus full
customer/operations registries).

The admin also carries a light/dark theme, clean per-screen URLs (deep-link + refresh
survive), styled Excel (.xlsx) export on the list screens, click-to-open read-only detail drawers
on the dense list screens, a one-click **WhatsApp reach-out** (free click-to-chat with
a pre-filled message, on enquiries, travellers and bookings), and a shared **numbered
pager** on every list screen (the audit log pages server-side; the rest page in-memory).

The admin is **responsive down to phone widths** — it's used on phones in the field, so new
UI must be built mobile-aware and checked at narrow widths (see `docs-internal/ARCHITECTURE.md`
§7.0b for the rule and the house patterns: table-scroll fades, `dvh` sheets, tile breakpoints).
See `docs-internal/ARCHITECTURE.md` for the full feature detail
and `docs-internal/MONEY_FLOW.md` / `MONEY_RULES.md` for the settlement model.

## Develop and build

```bash
npm install
npm run dev        # Vite dev server (proxies /admin to the Worker)
npm test           # unit tests (Vitest)
npm run build      # → dist/
npm run preview    # serve the build locally
```

Local dev reads env files (not committed): `.env.local` holds the API base URL
(`VITE_API_BASE`), and `.env.development.local` holds the dev bearer token
(`VITE_ADMIN_TOKEN`, dev-mode only). In production the bundle ships **no token** and
authenticates via the Cloudflare Access JWT.

Worker deployment and database migrations are handled from `../worker/` with `wrangler`.

## Internal docs

Detailed design philosophy, the money/settlement model, partner usage guides, and
architecture/status notes are kept **privately** in `docs-internal/` (gitignored, not part
of the public repo).
