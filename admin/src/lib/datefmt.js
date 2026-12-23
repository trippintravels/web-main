// Pure date helpers for the admin. Date values are plain 'YYYY-MM-DD' strings with no
// timezone — parse them by hand (never `new Date('YYYY-MM-DD')`, which is UTC and can shift
// a day when formatted in local time).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function pad2(n) { return (n < 10 ? '0' : '') + n; }

// 'YYYY-MM-DD' → { y, m, d } (m is 1-12). '' / malformed / impossible → null.
export function parseISO(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s).trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y, m: mo, d };
}

// 'YYYY-MM-DD' → '22 Dec 2026' (house format, design.md §8). '' / invalid → ''.
export function formatHouse(s) {
  const p = parseISO(s);
  return p ? p.d + ' ' + MONTHS[p.m - 1] + ' ' + p.y : '';
}

export function todayISO() {
  const t = new Date();
  return t.getFullYear() + '-' + pad2(t.getMonth() + 1) + '-' + pad2(t.getDate());
}
