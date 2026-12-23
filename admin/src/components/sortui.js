// Shared "Sort by" control for the list screens (Travel/Car bookings, Payments, Expenses).
// A field dropdown + a ▲/▼ direction toggle, rendered as the LEFTMOST item of a .tt-fbar.
// Sort lives in its own state.sort ({ by, dir }) so "Reset filters" never disturbs it.
// Default everywhere: by:'date', dir:'desc' (newest first).

export const DEFAULT_SORT = () => ({ by: 'date', dir: 'desc' });

const dirGlyph = (d) => (d === 'asc' ? '▲' : '▼');
const dirTitle = (d) => (d === 'asc' ? 'Oldest / lowest first' : 'Newest / highest first');

// options: [{ v, l }] — the selectable fields. Returns the select field + the toggle button
// as two sibling flex items (so each keeps the standard .tt-field control width).
export function sortField(options, sort){
  return '<label class="tt-field tt-sortby"><span>Sort by</span><select data-sort="by">'
    + options.map(o => '<option value="' + o.v + '"' + (sort.by === o.v ? ' selected' : '') + '>' + o.l + '</option>').join('')
    + '</select></label>'
    + '<button type="button" class="tt-sortdir" data-sort="dir" aria-label="Toggle sort direction" title="' + dirTitle(sort.dir) + '">' + dirGlyph(sort.dir) + '</button>';
}

// Wire the control inside `root`. Mutates `sort` and calls onChange() (the screen's renderList).
// The dir button updates its own glyph/title in place so the filter bar isn't rebuilt.
export function wireSort(root, sort, onChange){
  const by = root.querySelector('[data-sort="by"]');
  if (by) by.addEventListener('change', () => { sort.by = by.value; onChange(); });
  const dir = root.querySelector('[data-sort="dir"]');
  if (dir) dir.addEventListener('click', () => {
    sort.dir = sort.dir === 'asc' ? 'desc' : 'asc';
    dir.textContent = dirGlyph(sort.dir); dir.title = dirTitle(sort.dir);
    onChange();
  });
}

const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// null/NaN amounts (e.g. a distance trip still pending) group at the bottom of the active order
const num = (n) => (n == null || isNaN(n)) ? Number.NEGATIVE_INFINITY : n;

// Return a sorted COPY of rows. keys = { date:(r)=>[k1,k2,…], amount:(r)=>number|null, added?:(r)=>string }.
// 'date' compares the key array in order (start then end on two-date screens); every mode
// tie-breaks on created_at so equal dates keep a stable, sensible order.
export function sortRows(rows, sort, keys){
  const mul = sort.dir === 'asc' ? 1 : -1;
  const added = keys.added || ((r) => r.created_at || '');
  return rows.slice().sort((a, b) => {
    let c = 0;
    if (sort.by === 'amount'){
      c = cmpStr(num(keys.amount(a)), num(keys.amount(b)));
      if (c === 0) c = cmpStr(added(a), added(b));
    } else if (sort.by === 'added'){
      c = cmpStr(added(a), added(b));
    } else { // 'date'
      const da = keys.date(a), db = keys.date(b);
      for (let i = 0; i < da.length && c === 0; i++) c = cmpStr(da[i] || '', db[i] || '');
      if (c === 0) c = cmpStr(added(a), added(b));
    }
    return c * mul;
  });
}

// the standard field list (all four screens use the same three)
export const SORT_OPTS = [{ v: 'date', l: 'Date' }, { v: 'amount', l: 'Amount' }, { v: 'added', l: 'Recently added' }];
