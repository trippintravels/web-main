// Standard numbered pager — shared across list screens that paginate server-side.
// Layout mirrors the house design: a "Showing page N of M" jump box on the left, the
// «  ‹  1 2 3 … 8 9 10  ›  » button strip in the middle, and a "Rows per page" select on
// the right. Styles live in the `.tt-pager` block in index.css (the select is registered
// in the central appearance:none skin list, so it matches every other control cross-browser).
//
// It renders an HTML string and wires its own events (same pattern as sortui.js): the
// OWNING screen holds `page` / `pageSize` in its state, re-fetches on the callbacks, and
// re-renders the pager. The component itself is stateless.
//
//   import { renderPagination, wirePagination } from '@/components/pagination.js';
//   foot.innerHTML = renderPagination({ page, pageCount, total, pageSize });
//   wirePagination(foot, { onPage: (n) => { state.page = n; load(); },
//                          onPageSize: (n) => { state.pageSize = n; state.page = 1; load(); } });

export const DEFAULT_PAGE_SIZES = [10, 20, 50, 100];

// Pure: which page tokens to show. Returns a mix of page numbers and '…' gap markers.
//   edge   — pages pinned at each end (3 → 1 2 3 … 8 9 10)
//   around — pages on each side of the current page
// A single-page gap is filled with the number instead of an ellipsis (no "… 7 …").
export function pageItems(page, pageCount, { edge = 3, around = 1 } = {}) {
  const n = Math.max(1, pageCount | 0);
  const cur = Math.min(Math.max(1, page | 0), n);
  const keep = new Set();
  for (let i = 1; i <= Math.min(edge, n); i++) keep.add(i);
  for (let i = Math.max(1, n - edge + 1); i <= n; i++) keep.add(i);
  for (let i = Math.max(1, cur - around); i <= Math.min(n, cur + around); i++) keep.add(i);
  const sorted = [...keep].sort((a, b) => a - b);
  const out = [];
  let prev = 0;
  for (const p of sorted) {
    if (prev) {
      if (p - prev === 2) out.push(prev + 1);     // fill a lone gap with its page
      else if (p - prev > 2) out.push('…');
    }
    out.push(p);
    prev = p;
  }
  return out;
}

const navBtn = (dir, glyph, label, disabled) =>
  '<button type="button" class="tt-pg-btn" data-pg="' + dir + '" aria-label="' + label + '"'
  + (disabled ? ' disabled' : '') + '>' + glyph + '</button>';

// opts:
//   page, pageCount, pageSize   (required-ish; sensible fallbacks)
//   total        — row count, shown only via the jump "of M" (optional)
//   pageSizes    — rows-per-page choices (default DEFAULT_PAGE_SIZES, current value merged in)
//   rowsLabel    — the right-hand label (default "Rows per page")
export function renderPagination(opts) {
  const o = opts || {};
  const pageCount = Math.max(1, o.pageCount | 0 || 1);
  const page = Math.min(Math.max(1, o.page | 0 || 1), pageCount);
  const pageSize = o.pageSize | 0 || DEFAULT_PAGE_SIZES[0];
  const rowsLabel = o.rowsLabel || 'Rows per page';
  const sizes = [...new Set([...(o.pageSizes || DEFAULT_PAGE_SIZES), pageSize])].sort((a, b) => a - b);

  const info =
    '<div class="tt-pager-info">Showing page '
    + '<input type="number" class="tt-pg-jump" min="1" max="' + pageCount + '" value="' + page + '" aria-label="Go to page">'
    + ' of ' + pageCount + '</div>';

  const nums = pageItems(page, pageCount).map((it) =>
    it === '…'
      ? '<span class="tt-pg-gap" aria-hidden="true">…</span>'
      : '<button type="button" class="tt-pg-num' + (it === page ? ' is-current' : '') + '" data-pg="num" data-page="' + it + '"'
        + (it === page ? ' aria-current="page"' : '') + '>' + it + '</button>'
  ).join('');

  const nav =
    '<div class="tt-pager-nav">'
    + navBtn('first', '\u00AB', 'First page', page <= 1)
    + navBtn('prev', '\u2039', 'Previous page', page <= 1)
    + nums
    + navBtn('next', '\u203A', 'Next page', page >= pageCount)
    + navBtn('last', '\u00BB', 'Last page', page >= pageCount)
    + '</div>';

  const size =
    '<label class="tt-pager-size">' + rowsLabel
    + '<select class="tt-pager-rows" aria-label="' + rowsLabel + '">'
    + sizes.map((s) => '<option value="' + s + '"' + (s === pageSize ? ' selected' : '') + '>' + s + '</option>').join('')
    + '</select></label>';

  return '<div class="tt-pager">' + info + nav + size + '</div>';
}

// Client-side helper for screens that already hold the full filtered+sorted array in
// memory (bookings, payments, expenses, travellers, enquiries, drivers — not the audit
// log, which pages server-side). Clamps `state.page` into range (writing the clamp back),
// slices out the current page, and returns the pager HTML. The pager shows whenever there
// is at least one row (a single page renders "page 1 of 1" with the nav disabled and the
// rows-per-page select live) — consistent with the audit log; only a genuinely empty set
// (no rows) returns empty HTML.
//
//   const { slice, html } = paginate(sortedFilteredRows, state);   // state = { page, pageSize }
//   list.innerHTML = slice.map(rowHtml).join('');
//   foot.innerHTML = html;
//   wirePagination(foot, { onPage: (n) => { state.page = n; renderList(); },
//                          onPageSize: (n) => { state.pageSize = n; state.page = 1; renderList(); } });
export function paginate(rows, state) {
  const pageSize = Math.max(1, (state.pageSize | 0) || 10);
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, (state.page | 0) || 1), pageCount);
  state.page = page;            // persist the clamp (e.g. after a filter shrank the set)
  const start = (page - 1) * pageSize;
  const slice = rows.slice(start, start + pageSize);
  const html = total > 0 ? renderPagination({ page, pageCount, total, pageSize }) : '';
  return { slice, total, page, pageCount, html };
}

// Wire a rendered pager inside `root`. Both callbacks are optional.
//   onPage(n)     — a page button or the jump box asked to move to page n (already clamped)
//   onPageSize(n) — the rows-per-page select changed
export function wirePagination(root, { onPage, onPageSize } = {}) {
  const pager = root.querySelector('.tt-pager');
  if (!pager) return;
  const jump = pager.querySelector('.tt-pg-jump');
  const max = Number(jump && jump.getAttribute('max')) || 1;
  const cur = Number(jump && jump.value) || 1;
  const clamp = (n) => Math.min(Math.max(1, n | 0 || 1), max);
  const go = (n) => { const c = clamp(n); if (onPage && c !== cur) onPage(c); };

  pager.querySelectorAll('[data-pg]').forEach((btn) => btn.addEventListener('click', () => {
    const kind = btn.getAttribute('data-pg');
    if (kind === 'first') go(1);
    else if (kind === 'prev') go(cur - 1);
    else if (kind === 'next') go(cur + 1);
    else if (kind === 'last') go(max);
    else if (kind === 'num') go(Number(btn.getAttribute('data-page')));
  }));

  if (jump) {
    const commit = () => { const c = clamp(jump.value); jump.value = c; if (onPage && c !== cur) onPage(c); };
    jump.addEventListener('change', commit);
    jump.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } });
  }

  const sel = pager.querySelector('.tt-pager-rows');
  if (sel && onPageSize) sel.addEventListener('change', () => onPageSize(Number(sel.value)));
}
