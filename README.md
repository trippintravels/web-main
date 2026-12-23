# Trippin' Travels — public site

The marketing site for **Trippin' Travels**, a bespoke travel and car-rental operator in
**North Bengal / the Eastern Himalaya**. It's a single-page React/Vite app served at
**`trippintravels.in`**: a browsable showcase of regions, zones and offbeat hamlets, an
"our story" page, and an enquiry drawer that emails leads to the team.

This README covers the **public site** (the repo root and `src/`). The internal **admin
app** lives in [`admin/`](admin/) and has its own README.

## Stack and hosting

- **Framework:** React 19 + **Vite** (SPA). Runtime deps are just `react` / `react-dom`;
  everything else is dev tooling.
- **Hosting:** static build on **GitHub Pages** at `trippintravels.in` (apex domain, so
  the Vite `base` is `/`).
- **Routing:** **hash-based** (`#/…`), so it needs no server rewrites and stays
  deep-linkable on GitHub Pages.
- **Enquiry backend:** a Cloudflare Worker receives form submissions, emails them, and
  stores them for the admin team. Its source is in `worker/`.

## Repo layout

```
web-main/                  (monorepo)
├── index.html             Vite entry (self-hosted display font + favicons)
├── vite.config.js         React plugin, base '/', @/ → src alias
├── src/
│   ├── app/               App.jsx (routing + viewport split) + main.jsx (mount)
│   ├── pages/             one component per screen (home, story, region, zone, …)
│   ├── components/        presentational components (nav, footer, maps, enquiry, …)
│   ├── data/              site content (copy, nav/footer, destinations, offbeat)
│   ├── lib/               hash router, scroll parallax/reveal, enquiry POST helper
│   ├── maps/              per-region SVG map geometry
│   ├── design-system/     design tokens + motion keyframes
│   └── index.css          base + component styles (imports the design system)
├── public/                static assets (photos, fonts, favicons)
├── admin/                 internal admin app (separate — see admin/README.md)
└── worker/                Cloudflare Worker (enquiry notifier + admin API)
```

Imports use the `@/` alias (e.g. `@/lib/route.js`), mapped to `src/` in `vite.config.js`
and `jsconfig.json`.

## Pages and routing

`src/app/App.jsx` renders one page per hash and picks a **desktop or mobile** variant at a
single 900px breakpoint:

| Hash | Page |
|---|---|
| `#/` (or anything unmatched) | Home |
| `#/our-story` · `#/our-story/<section>` | Our story (scrolls to the section) |
| `#/destinations/<region>` | Region (hero + interactive zone map + zone index) |
| `#/destinations/<region>/<zone>` | Zone (intro + sights) |
| `#/destinations/offbeat-unexplored` | Offbeat register (field map + hamlet index) |
| `#/destinations/offbeat-unexplored/<hamlet>` | Hamlet page |

Unknown region/zone slugs fall back rather than render blank. A region only becomes a live
link once it's listed in `LIVE_REGIONS` in `src/data/data.js`; until then it renders as
plain text, never a link to nothing.

## Content model

Content is data-driven, so copy and photos swap without touching components:

- **`data/data.js`** — homepage rows, services, process, nav, footer, story, and shared
  contact/social details, plus the `LIVE_REGIONS` gate.
- **`data/destinations.js`** — regions → zones → sights.
- **`data/offbeat.js`** — offbeat hamlets, each carrying its own map-pin coordinate so the
  numbered pins and the field index stay in step.
- **`maps/*.js`** — per-region SVG geometry consumed by the map components.
- **Photos** — self-hosted under `public/photos/`, so the site can't lose imagery to a
  third-party outage. Swapping in real photography is a one-file change per image.

## Enquiry flow

The enquiry form (`lib/sendEnquiry.js`) posts to the notifier Worker, which emails the
lead and stores it for the admin **Enquiries** screen.

- **Anti-spam:** Cloudflare **Turnstile**.
- The client-side notifier key is **public by design** (Vite inlines `VITE_*` vars into the
  bundle) — it's a bot speed-bump, not auth. Real defense (origin check, rate limit, body
  cap) lives in the Worker.
- **Graceful fallback:** if the notifier isn't configured, the form invites people to email
  the team directly instead of failing.

## Design

- **Type:** self-hosted **Great Vibes** (display) + **Cinzel** (wordmark) + **Hanken
  Grotesk** (everything else).
- **Styling:** one design system under `src/design-system/` and `src/index.css` — palette
  tokens plus the 900px desktop/mobile switch. Components use CSS variables, not inline hex.

## Develop, build, deploy

```bash
npm install
npm run dev        # Vite dev server
npm test           # unit tests (Vitest)
npm run build      # → dist/
npm run preview    # serve the build locally
npm run deploy     # build + publish to GitHub Pages
```

- **CI:** GitHub Actions builds and publishes to GitHub Pages on each push to `main`.
- **Build-time env** (inlined by Vite; set as GitHub Actions repository secrets for prod, or
  a local `.env` for dev): `VITE_NOTIFIER_URL`, `VITE_NOTIFIER_KEY`,
  `VITE_TURNSTILE_SITEKEY`. All optional — unset just points the enquiry form at email.
