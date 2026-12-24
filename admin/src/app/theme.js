// Light / dark theme. The choice is persisted; with none saved we follow the OS.
//
// The `data-theme` attribute lives on <html> (document.documentElement), NOT #dash-root,
// because `body`'s background sits outside #dash-root's token scope and must flip too. The
// dark token values are defined under `html[data-theme="dark"] #dash-root` in the design
// system (tokens.css). An inline script in index.html sets the attribute before first
// paint (no flash); this module is the single source of truth everything else uses.

const KEY = 'tt.theme';
const DEFAULT = 'light';   // default is light; the user opts into dark and it's remembered

// The user's saved choice, or null when they've never chosen.
export function storedTheme() {
  try { const t = localStorage.getItem(KEY); return t === 'light' || t === 'dark' ? t : null; } catch (_) { return null; }
}

// What to show now: the saved choice, else the default (light).
export function resolveTheme() { return storedTheme() || DEFAULT; }

// What's currently applied to the document.
export function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

export function applyTheme(t) {
  document.documentElement.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light');
}

// Apply the resolved theme at boot. Idempotent with the inline no-flash script.
export function initTheme() { applyTheme(resolveTheme()); }

// Flip to an explicit theme, persist it, and let the caller react (re-skin canvas charts).
export function setTheme(t, onChange) {
  applyTheme(t);
  try { localStorage.setItem(KEY, t); } catch (_) {}
  if (typeof onChange === 'function') onChange(currentTheme());
}

export function toggleTheme(onChange) {
  setTheme(currentTheme() === 'dark' ? 'light' : 'dark', onChange);
}
