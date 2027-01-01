// Client-side route map for the History-API router: screen key <-> URL path.
// Single source of truth for the mapping (app.js owns the render side). dashboard
// is the home ('/'); every other screen lives at a root-level slug. These paths
// must never collide with the reserved same-host prefixes owned elsewhere:
//   /admin/*   -> the Worker API (same-origin fetch + the Vite dev proxy)
//   /cdn-cgi/* -> Cloudflare Access (incl. the logout link)
//   /assets/*, /favicon.svg, /icons.svg, /logo-mark-sm.png -> static build output
// If you add a screen to app.js's SCREENS map, add its slug here too — the drift
// guard in router.test.js fails otherwise, so a screen can't silently 404.
const KEY_TO_SLUG = {
  dashboard:   '',              // '/' (home)
  enquiries:   'enquiries',
  travel:      'travel-bookings',
  carb:        'car-bookings',
  payments:    'payments',
  travellers:  'travellers',
  cars:        'cars',
  drivers:     'drivers',
  partners:    'partners',
  expenses:    'expenses',
  settlements: 'settlements',
  moneyflow:   'money-flow',
  devconsole:  'developers-console',   // reached from the account menu, not the sidebar
};

const SLUG_TO_KEY = Object.fromEntries(
  Object.entries(KEY_TO_SLUG).map(([k, s]) => [s, k]),
);

// Old slugs kept resolvable so existing bookmarks still open the right screen; the
// boot normaliser then rewrites the bar to the canonical path (KEY_TO_SLUG above).
const SLUG_ALIASES = {
  'audit-logs': 'devconsole',   // renamed when Audit logs became the Developer's Console
};

// Every routable screen key, in declaration order.
export const ROUTE_KEYS = Object.keys(KEY_TO_SLUG);

// The URL path for a screen key. dashboard -> '/', others -> '/slug'. An unknown
// key falls back to '/' so a bad call can never produce a broken href.
export function pathFromKey(key) {
  const slug = KEY_TO_SLUG[key];
  return '/' + (slug || '');
}

// The screen key for a URL pathname, matched on the FIRST path segment only — so a
// future deep link such as /travel-bookings/T6 still resolves to its screen. A
// trailing slash is tolerated; '/' (or '') is the dashboard. An unrecognised path
// returns null, and the caller falls back to the dashboard.
export function keyFromPath(pathname) {
  const seg = String(pathname || '/').replace(/^\/+/, '').split('/')[0].toLowerCase();
  if (seg === '') return 'dashboard';
  return SLUG_TO_KEY[seg] || SLUG_ALIASES[seg] || null;
}
