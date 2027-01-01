// App shell: persistent top bar + sidebar, client-side routing, mobile drawer.
import { I, svg } from '@/components/icons.js';
import { get, post } from '@/api/client.js';
import { renderDashboard, redrawDashboardTheme } from '@/pages/dashboard.js';
import { renderPartners } from '@/pages/partners.js';
import { renderCars } from '@/pages/cars.js';
import { renderDrivers } from '@/pages/drivers.js';
import { renderCarBookings } from '@/pages/carbookings.js';
import { renderTravelBookings } from '@/pages/travelbookings.js';
import { renderPayments } from '@/pages/payments.js';
import { renderTravellers } from '@/pages/travellers.js';
import { renderEnquiries } from '@/pages/enquiries.js';
import { renderExpenses } from '@/pages/expenses.js';
import { renderSettlements } from '@/pages/settlements.js';
import { renderMoneyFlow } from '@/pages/moneyflow.js';
import { renderDevConsole } from '@/pages/devconsole.js';
import { setCurrentUser } from '@/app/session.js';
import { initDatePickers } from '@/components/datepicker.js';
import { initScrollFades } from '@/components/scrollfade.js';
import { initFilterCollapse } from '@/components/filtercollapse.js';
import { toggleTheme, currentTheme } from '@/app/theme.js';
import { keyFromPath, pathFromKey } from '@/app/router.js';

export const SHELL_HTML = `<div class="tt">
  <div class="tt-top">
    <div class="tt-brand">
      <button class="tt-burger" id="tt-burger" aria-label="Open menu">${svg(I.menu)}</button>
      <button class="tt-brand-home" id="tt-brand-home" aria-label="Go to dashboard"><span class="tt-logo"></span><span class="tt-word">TRIPPIN'&nbsp;TRAVELS</span></button>
    </div>
    <div class="tt-acct-top" id="tt-acct-top"></div>
  </div>
  <div class="tt-shell">
    <div class="tt-scrim" id="tt-scrim"></div>
    <aside class="tt-side" id="tt-side"></aside>
    <main class="tt-main" id="tt-main" style="position:relative;"></main>
  </div>
</div>`;

const NAV = [
  { sec:'Overview',       items:[{k:'dashboard', ic:'dash', label:'Dashboard'}] },
  { sec:'Operations',     items:[{k:'enquiries', ic:'enquiry', label:'Enquiries'},{k:'travel', ic:'travel', label:'Travel bookings'},{k:'carb', ic:'car', label:'Car bookings'},{k:'payments', ic:'pay', label:'Payments'},{k:'travellers', ic:'traveller', label:'Travellers'}] },
  { sec:'Fleet & people', items:[{k:'cars', ic:'fleet', label:'Cars'},{k:'drivers', ic:'driver', label:'Drivers'},{k:'partners', ic:'partners', label:'Partners'}] },
  { sec:'Finance',        items:[{k:'expenses', ic:'expense', label:'Expenses'},{k:'settlements', ic:'settle', label:'Settlements'},{k:'moneyflow', ic:'rev', label:'How money flows'}] },
];

const SCREENS = { dashboard: renderDashboard, partners: renderPartners, cars: renderCars, drivers: renderDrivers, carb: renderCarBookings, travel: renderTravelBookings, payments: renderPayments, travellers: renderTravellers, enquiries: renderEnquiries, expenses: renderExpenses, settlements: renderSettlements, moneyflow: renderMoneyFlow, devconsole: renderDevConsole };
let current = 'dashboard';

// Sidebar collapse (desktop): a pinned toggle at the bottom shrinks the sidebar to a 64px
// icon rail; state persists across sessions. Mobile uses the full drawer, so it's hidden there.
const COLLAPSE_KEY = 'tt.sidebar.collapsed';
let navCollapsed = (() => { try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch (_) { return false; } })();
const COLLAPSE_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m11 17-5-5 5-5"/><path d="m18 17-5-5 5-5"/></svg>';
function applyCollapsed(){
  const r = document.getElementById('dash-root'); if (r) r.classList.toggle('nav-collapsed', navCollapsed);
  const side = document.getElementById('tt-side');
  if (side) side.querySelectorAll('.tt-nav').forEach(el => {
    const s = el.querySelector('span');                       // show the label as a tooltip only while collapsed
    if (navCollapsed && s) el.setAttribute('title', s.textContent); else el.removeAttribute('title');
  });
  const b = document.getElementById('tt-collapse');
  if (b) b.setAttribute('aria-label', navCollapsed ? 'Expand sidebar' : 'Collapse sidebar');
}
function toggleCollapsed(){
  navCollapsed = !navCollapsed;
  try { localStorage.setItem(COLLAPSE_KEY, navCollapsed ? '1' : '0'); } catch (_) {}
  applyCollapsed();
}

const esc = (s) => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
// Signed-in account shown in the sidebar. Default (dev / no match) = Administrator;
// in production (behind Cloudflare Access) we resolve the real partner by email.
const acct = { name: 'Administrator', initial: 'A', sub: import.meta.env.DEV ? 'signed in (dev)' : 'signed in' };

// In prod, Cloudflare Access exposes the logged-in email at /cdn-cgi/access/get-identity.
// Match it to a partner and show their first name; fall back to Administrator.
async function resolveAccount(){
  if (import.meta.env.DEV) return;                       // no Access locally — keep the default
  try {
    const res = await fetch('/cdn-cgi/access/get-identity', { credentials: 'include' });
    if (!res.ok) return;
    const id = await res.json();
    const email = ((id && id.email) || '').trim().toLowerCase();
    if (!email) return;
    const users = (await get('users')).data || [];
    const u = users.find(x => (x.email || '').trim().toLowerCase() === email);
    setCurrentUser(u ? { id: u.id, name: u.name, email: u.email } : null);   // who's signed in (for audit fields)
    const first = u && u.name ? u.name.trim().split(/\s+/)[0] : '';
    if (first) { acct.name = first; acct.initial = first.charAt(0).toUpperCase(); buildAccount(); }
  } catch (_) { /* keep the default */ }
}

function buildSidebar(){
  const side = document.getElementById('tt-side'); if (!side) return;
  let h = '<div class="tt-side-scroll">';
  NAV.forEach(g => {
    h += '<div class="tt-navsec">' + g.sec + '</div>';
    g.items.forEach(it => {
      h += '<div class="tt-nav' + (it.k === current ? ' on' : '') + '" data-screen="' + it.k + '">' + svg(I[it.ic]) + '<span>' + it.label + '</span></div>';
    });
  });
  h += '</div>';   // close .tt-side-scroll (the scrollable nav region)
  h += '<button type="button" class="tt-collapse" id="tt-collapse">' + COLLAPSE_SVG + '<span>Collapse</span></button>';
  side.innerHTML = h;
  side.querySelectorAll('[data-screen]').forEach(el =>
    el.addEventListener('click', () => { navigate(el.getAttribute('data-screen')); closeMenu(); }));
  const cb = document.getElementById('tt-collapse'); if (cb) cb.addEventListener('click', toggleCollapsed);
  applyCollapsed();
}

// The signed-in account lives in the top bar (greeting + avatar). Clicking it opens a
// small menu whose only item logs out (Cloudflare Access logout — clears the Zero-Trust
// session in prod). Logout no longer lives in the sidebar.
let acctMenuGlobalWired = false;
// The theme toggle's icon + label name the mode it switches TO (moon → go dark, sun → go light).
function themeItemInner(){
  return currentTheme() === 'dark' ? svg(I.sun) + '<span>Light Mode</span>' : svg(I.moon) + '<span>Dark Mode</span>';
}
function buildAccount(){
  const el = document.getElementById('tt-acct-top'); if (!el) return;
  el.innerHTML =
    '<button type="button" class="tt-acct-btn" id="tt-acct-btn" aria-haspopup="menu" aria-expanded="false">'
    +   '<span class="tt-greet">Hi, ' + esc(acct.name) + '!</span>'
    +   '<span class="tt-av-top">' + esc(acct.initial) + '</span>'
    + '</button>'
    + '<div class="tt-acct-menu" id="tt-acct-menu" role="menu" hidden>'
    +   '<button type="button" class="tt-acct-item" id="tt-theme-item" role="menuitemcheckbox" aria-checked="' + (currentTheme() === 'dark' ? 'true' : 'false') + '">' + themeItemInner() + '</button>'
    +   '<button type="button" class="tt-acct-item" id="tt-devconsole-item" role="menuitem">' + svg(I.code) + '<span>Developer\'s Console</span></button>'
    +   '<div class="tt-acct-sep" role="separator"></div>'
    +   '<a class="tt-acct-item danger" id="tt-logout-item" href="/cdn-cgi/access/logout" role="menuitem">' + svg(I.logout) + '<span>Logout</span></a>'
    + '</div>';
  const btn = document.getElementById('tt-acct-btn');
  const menu = document.getElementById('tt-acct-menu');
  if (btn && menu) btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const show = menu.hidden;
    menu.hidden = !show;
    btn.setAttribute('aria-expanded', show ? 'true' : 'false');
  });
  // On logout, clear the per-tab "already logged this session" flag so the NEXT sign-in
  // in this same tab records a fresh login (otherwise sessionStorage survives the Access
  // logout→login round-trip and the second login would be deduped away).
  const logoutItem = document.getElementById('tt-logout-item');
  if (logoutItem) logoutItem.addEventListener('click', () => {
    try { sessionStorage.removeItem('tt.sessionLogged'); } catch (_) { /* ignore */ }
  });
  const dcItem = document.getElementById('tt-devconsole-item');
  if (dcItem) dcItem.addEventListener('click', (e) => {
    e.stopPropagation();
    const m = document.getElementById('tt-acct-menu'); const b = document.getElementById('tt-acct-btn');
    if (m) m.hidden = true; if (b) b.setAttribute('aria-expanded', 'false');
    navigate('devconsole');     // reached from the account menu, so it's not a sidebar key
  });
  const themeItem = document.getElementById('tt-theme-item');
  if (themeItem) themeItem.addEventListener('click', (e) => {
    e.stopPropagation();   // keep the menu open so the choice can be flipped back
    toggleTheme(() => {
      const it = document.getElementById('tt-theme-item');
      if (it) { it.innerHTML = themeItemInner(); it.setAttribute('aria-checked', currentTheme() === 'dark' ? 'true' : 'false'); }
      if (current === 'dashboard') redrawDashboardTheme();   // only the charts are JS-coloured; the rest is CSS tokens
    });
  });
  if (!acctMenuGlobalWired) {        // close on outside click / Escape — registered once
    acctMenuGlobalWired = true;
    const closeAcct = () => {
      const m = document.getElementById('tt-acct-menu'); const b = document.getElementById('tt-acct-btn');
      if (m) m.hidden = true; if (b) b.setAttribute('aria-expanded', 'false');
    };
    document.addEventListener('click', (e) => {
      const m = document.getElementById('tt-acct-menu'); const b = document.getElementById('tt-acct-btn');
      if (m && !m.hidden && b && !b.contains(e.target) && !m.contains(e.target)) closeAcct();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAcct(); });
  }
}

function labelOf(k){ for (const g of NAV) for (const it of g.items) if (it.k === k) return it.label; return k; }

function placeholder(main, label){
  main.innerHTML =
    '<div class="tt-head"><div><h1 class="tt-h1">' + label + '</h1><div class="tt-lede">Coming next.</div></div></div>' +
    '<div class="tt-card"><div class="tt-empty">This screen is on the way.</div></div>';
}

// Render a screen into #tt-main. Pure view swap — no history side-effects, so it's
// safe to call both from user navigation and when replaying a browser back/forward.
function show(k){
  current = k;
  buildSidebar();
  const main = document.getElementById('tt-main'); if (!main) return;
  main.style.position = 'relative';
  const fn = SCREENS[k];
  if (fn) fn(main); else placeholder(main, labelOf(k));
  main.scrollTop = 0;
}

// User navigation: render the screen and push a history entry so the URL reflects it
// (refresh and back/forward then work). Re-selecting the current screen re-renders but
// replaces the entry instead of stacking a duplicate. All callers (sidebar clicks, the
// dashboard tt-nav links) go through here, so every navigation updates the URL.
function navigate(k){
  const path = pathFromKey(k);
  if (k === current) history.replaceState({ k }, '', path);
  else history.pushState({ k }, '', path);
  show(k);
}

// Record a login in our own audit log, ONCE per browser tab-session: sessionStorage
// survives a refresh (so an F5 is suppressed) but not a new tab / reopen / re-auth (so
// those log again). The Worker attributes it to the Cloudflare Access email. Entirely
// fire-and-forget — a failure never blocks the app.
function pingSession(){
  try {
    if (sessionStorage.getItem('tt.sessionLogged') === '1') return;
    sessionStorage.setItem('tt.sessionLogged', '1');
  } catch (_) { /* no sessionStorage (private mode etc.) → just log it */ }
  post('audit/session').catch(() => {});
}

function openMenu(){ const r = document.getElementById('dash-root'); if (r) r.classList.add('nav-open'); }
function closeMenu(){ const r = document.getElementById('dash-root'); if (r) r.classList.remove('nav-open'); }

export function initApp(){
  buildSidebar();
  buildAccount();
  const b = document.getElementById('tt-burger'); if (b) b.addEventListener('click', openMenu);
  const sc = document.getElementById('tt-scrim'); if (sc) sc.addEventListener('click', closeMenu);
  // The top-bar logo + wordmark is a home link back to the dashboard.
  const home = document.getElementById('tt-brand-home'); if (home) home.addEventListener('click', () => { navigate('dashboard'); closeMenu(); });
  // screens (e.g. dashboard action links) request navigation via a tt-nav event
  document.addEventListener('tt-nav', (e) => { const k = e.detail; if (k && NAV.some(g => g.items.some(it => it.k === k))) { navigate(k); closeMenu(); } });
  resolveAccount();   // prod: swap "Administrator" for the signed-in partner's first name
  pingSession();      // record this sign-in in our own audit log (deduped per tab)
  // Browser back/forward: replay the target screen without pushing a new entry.
  window.addEventListener('popstate', () => { show(keyFromPath(location.pathname) || 'dashboard'); });
  // Restore the screen from the URL on load (deep link / refresh); an unrecognised
  // path falls back to the dashboard. replaceState normalises the bar (trailing
  // slash, bad path) without adding a history entry. The query string is preserved so
  // a screen's own in-page state (e.g. the Developers Console ?tab=) survives a refresh.
  const bootKey = keyFromPath(location.pathname) || 'dashboard';
  history.replaceState({ k: bootKey }, '', pathFromKey(bootKey) + location.search);
  show(bootKey);
  // Cover native date inputs with a cross-browser skin, now and on every later render.
  initDatePickers(document.getElementById('tt-main'));
  // Fade the edges of horizontally-scrollable tables to signal more content sideways.
  initScrollFades(document.getElementById('tt-main'));
  // On phones, collapse each screen's filter bar behind a chevron so the table isn't pushed down.
  initFilterCollapse(document.getElementById('tt-main'));
}
