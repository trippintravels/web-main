// Pure formatting helpers for the Audit Logs screen (unit-tested in auditfmt.test.js).
// The Worker stores the action vocabulary, an entity name, a one-line summary, and
// either a field-level {from,to} diff (edits) or a row snapshot (create/delete). These
// helpers turn that raw shape into labels, badges and a readable change list — no DOM,
// no network, so a screen can render and a test can assert the same output.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n) => (n < 10 ? '0' : '') + n;

// created_at is stored as UTC 'YYYY-MM-DD HH:MM:SS'. The business runs entirely in
// IST, so show IST wall-clock (+05:30) — deterministic (a fixed offset, not the
// viewer's machine zone), so it reads correctly for everyone and is testable.
export function fmtWhen(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s == null ? '' : s));
  if (!m) return String(s == null ? '' : s);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  d.setUTCMinutes(d.getUTCMinutes() + 330); // → IST
  return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ' · ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes());
}

// Action vocabulary → a friendly label + a .tt-badge variant (ok/wait/due/done/sky).
// Order here is also the Action filter's option order.
export const ACTIONS = [
  'login', 'create', 'update', 'cancel', 'restore', 'delete', 'deactivate',
  'payment.record', 'payment.delete', 'settle', 'unsettle', 'upload', 'file.delete',
  'contact',
];
const ACTION = {
  'login':          { label: 'Signed in',       badge: 'sky' },
  'create':         { label: 'Created',          badge: 'ok' },
  'update':         { label: 'Edited',           badge: 'wait' },
  'cancel':         { label: 'Cancelled',        badge: 'due' },
  'restore':        { label: 'Restored',         badge: 'ok' },
  'delete':         { label: 'Deleted',          badge: 'due' },
  'deactivate':     { label: 'Deactivated',      badge: 'wait' },
  'payment.record': { label: 'Recorded payment', badge: 'ok' },
  'payment.delete': { label: 'Deleted payment',  badge: 'due' },
  'settle':         { label: 'Settled',          badge: 'ok' },
  'unsettle':       { label: 'Un-settled',       badge: 'due' },
  'upload':         { label: 'Uploaded file',    badge: 'sky' },
  'file.delete':    { label: 'Deleted file',     badge: 'due' },
  'contact':        { label: 'Contacted (WhatsApp)', badge: 'sky' },
};
export function actionBadge(action) {
  return ACTION[action] || { label: String(action || '—'), badge: 'wait' };
}

// Entity → human noun. Order here is the Entity filter's option order.
export const ENTITIES = [
  'travel_booking', 'car_booking', 'payment', 'expense', 'car', 'driver',
  'user', 'customer', 'enquiry', 'settlement', 'split_config', 'file', 'session',
];
const ENTITY_LABEL = {
  travel_booking: 'Travel booking', car_booking: 'Car booking', payment: 'Payment',
  expense: 'Expense', car: 'Car', driver: 'Driver', user: 'Partner',
  customer: 'Traveller', enquiry: 'Enquiry', settlement: 'Settlement',
  split_config: 'Revenue split', file: 'File', session: 'Session',
};
export function entityLabel(entity) {
  if (!entity) return '';
  return ENTITY_LABEL[entity] || entity.replace(/_/g, ' ');
}

// The "who" label for a log row: the joined partner name, else the stored email. With
// neither (no identity on the row), we disambiguate by HOW the request authenticated —
// meta.via='token' is the local-dev bearer-token path → "Development Mode"; anything else
// stays "Unknown" (prod always carries a verified Access email, so an actor-less prod row
// is genuinely unattributable). Older rows predate meta.via and correctly read "Unknown".
export function actorLabel(row) {
  if (!row) return 'Unknown';
  if (row.actor_name) return row.actor_name;
  if (row.actor_email) return row.actor_email;
  const meta = parseMeta(row.meta_json);
  return meta && meta.via === 'token' ? 'Development Mode' : 'Unknown';
}

// 'cost_except_car' → 'Cost except car'; strips the leading '_' on synthetic keys
// (_hotels, _car_booking, …) so they read as plain words.
export function prettyField(key) {
  const k = String(key || '').replace(/^_+/, '').replace(/_/g, ' ').trim();
  return k ? k.charAt(0).toUpperCase() + k.slice(1) : '';
}

export function fmtVal(v) {
  if (v == null || v === '') return '—';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// Parse changes_json into a uniform list the drawer renders. Each entry is either a
// diff ({field, from, to}) or a plain value ({field, value}) — the Worker writes a
// {from,to} map for edits and a flat snapshot for create/delete.
export function parseChanges(changesJson) {
  if (!changesJson) return [];
  let obj;
  try { obj = typeof changesJson === 'string' ? JSON.parse(changesJson) : changesJson; }
  catch (_) { return []; }
  if (!obj || typeof obj !== 'object') return [];
  return Object.keys(obj).map((key) => {
    const v = obj[key];
    if (v && typeof v === 'object' && !Array.isArray(v) && ('from' in v || 'to' in v)) {
      return { field: prettyField(key), from: v.from ?? null, to: v.to ?? null, diff: true };
    }
    return { field: prettyField(key), value: v, diff: false };
  });
}

// Pretty-print the meta_json context (ip, country, user_agent, method, path).
export function parseMeta(metaJson) {
  if (!metaJson) return null;
  try { return typeof metaJson === 'string' ? JSON.parse(metaJson) : metaJson; }
  catch (_) { return null; }
}
