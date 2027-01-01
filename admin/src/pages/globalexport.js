// Global Export — the Developer's Console → Global Export tab. A statement-style builder: pick a
// period (month / year / custom), tick the datasets to include across three groups, and download
// ONE multi-sheet Excel workbook. Finance includes an optional summary cover sheet. The pure
// sheet-building lives in lib/globalexport.js; this file is the UI + data load + download.
import { get } from '@/api/client.js';
import { I, svg } from '@/components/icons.js';
import { buildXlsx } from '@/lib/xlsx.js';
import { DATASETS, GROUPS, periodRange, filterByPeriod, buildGlobalWorkbook } from '@/lib/globalexport.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DS_ICON = { travel: 'travel', car: 'car', payment: 'pay', expense: 'expense', traveller: 'traveller', enquiry: 'enquiry', fleet: 'fleet', driver: 'driver', partner: 'partners' };

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function renderGlobalExport(main) {
  const now = new Date();
  const state = {
    data: null, err: null,
    period: { mode: 'month', year: now.getFullYear(), month: now.getMonth() + 1, from: '', to: '' },
    ids: new Set(DATASETS.map((d) => d.id)),   // everything on by default
    summary: true,
  };

  // ---- data ----
  const ENDPOINTS = ['travel-bookings', 'car-bookings', 'payments', 'expenses', 'customers', 'enquiries', 'cars', 'drivers', 'users'];
  const KEYS = ['travel', 'car', 'payments', 'expenses', 'customers', 'enquiries', 'cars', 'drivers', 'users'];
  function load() {
    Promise.all(ENDPOINTS.map((p) => get(p)))
      .then((res) => { const d = {}; KEYS.forEach((k, i) => { d[k] = res[i].data || []; }); state.data = d; render(); })
      .catch((e) => { state.err = (e && e.data && (e.data.detail || e.data.error)) || e.message || 'Could not load the data to export.'; render(); });
  }

  // ---- helpers ----
  const curPeriod = () => periodRange(state.period.mode, state.period);
  function countFor(ds) {
    if (!state.data) return null;
    const rows = state.data[ds.dataKey] || [];
    // Finance rows are period-scoped; customer/ops export in full, so show their total count.
    return ds.group === 'finance' ? filterByPeriod(rows, ds.dateField, curPeriod().from, curPeriod().to).length : rows.length;
  }
  function sheetCount() {
    let n = state.summary ? 1 : 0;
    DATASETS.forEach((d) => { if (state.ids.has(d.id)) n += 1; });
    return n;
  }

  // ---- UI pieces ----
  function segmented() {
    const opt = (mode, label) => '<button type="button" class="tt-seg-btn' + (state.period.mode === mode ? ' on' : '') + '" data-mode="' + mode + '">' + label + '</button>';
    return '<div class="tt-seg" role="tablist">' + opt('month', 'Month') + opt('year', 'Year') + opt('custom', 'Custom') + opt('all', 'All') + '</div>';
  }
  function periodInputs() {
    const p = state.period;
    const years = []; for (let y = now.getFullYear(); y >= now.getFullYear() - 6; y--) years.push(y);
    const yearSel = (id) => '<label class="tt-field"><span>Year</span><select data-pd="year" id="' + id + '">' + years.map((y) => '<option value="' + y + '"' + (Number(p.year) === y ? ' selected' : '') + '>' + y + '</option>').join('') + '</select></label>';
    const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    if (p.mode === 'all') return '<div class="tt-ge-allnote">Every record, across all dates.</div>';
    if (p.mode === 'year') return yearSel('ge-year');
    if (p.mode === 'custom') {
      return '<label class="tt-field"><span>From</span><input type="date" data-pd="from" value="' + esc(p.from) + '"></label>'
        + '<label class="tt-field"><span>To</span><input type="date" data-pd="to" value="' + esc(p.to) + '"></label>';
    }
    const monthSel = '<label class="tt-field"><span>Month</span><select data-pd="month">' + MON.map((m, i) => '<option value="' + (i + 1) + '"' + (Number(p.month) === i + 1 ? ' selected' : '') + '>' + m + '</option>').join('') + '</select></label>';
    return monthSel + yearSel('ge-year');
  }
  function datasetRow(ds) {
    const c = countFor(ds);
    const badge = c == null ? '' : '<span class="tt-ge-count">' + c + '</span>';
    return '<label class="tt-check tt-ge-ds"><input type="checkbox" data-ds="' + ds.id + '"' + (state.ids.has(ds.id) ? ' checked' : '') + '>'
      + svg(I[DS_ICON[ds.id]] || I.doc) + '<span class="tt-ge-dslabel">' + esc(ds.label) + '</span>' + badge + '</label>';
  }
  function groupHeader(label, gid, note) {
    const items = DATASETS.filter((d) => d.group === gid);
    const allOn = items.every((d) => state.ids.has(d.id));
    return '<div class="tt-group"><h3>' + esc(label) + '</h3>'
      + (note ? '<span class="tt-ge-gnote">' + esc(note) + '</span>' : '')
      + '<span class="rule"></span>'
      + '<label class="tt-check tt-ge-all"><input type="checkbox" data-groupall="' + gid + '"' + (allOn ? ' checked' : '') + '><span>All</span></label></div>';
  }
  // Finance card owns the Period control (the period scopes only these sheets) + the summary toggle.
  function financeCard() {
    const items = DATASETS.filter((d) => d.group === 'finance');
    const summaryRow = '<label class="tt-check tt-ge-ds tt-ge-summary"><input type="checkbox" data-summary="1"' + (state.summary ? ' checked' : '') + '>'
      + svg(I.rev) + '<span class="tt-ge-dslabel">Financial summary <span class="tt-sub">· cover sheet</span></span></label>';
    return '<div class="tt-card tt-ge-group tt-ge-finance">'
      + groupHeader('Finance', 'finance')
      + '<div class="tt-ge-periodband">'
      + '<div class="tt-ge-periodhdr"><span class="tt-ge-plabel">Period</span><span class="tt-sub">scopes the Finance sheets only</span></div>'
      + '<div class="tt-ge-periodrow">' + segmented() + '<div class="tt-ge-pinputs">' + periodInputs() + '</div></div>'
      + '</div>'
      + summaryRow + items.map(datasetRow).join('')
      + '</div>';
  }
  // Customer data / Operations: registries, exported in full (period does not apply).
  function sideCard(g) {
    return '<div class="tt-card tt-ge-group">'
      + groupHeader(g.label, g.id, 'all records')
      + DATASETS.filter((d) => d.group === g.id).map(datasetRow).join('')
      + '</div>';
  }

  function render() {
    if (state.err) { main.innerHTML = '<div class="tt-card"><div class="tt-empty" style="color:var(--tt-bad)">' + esc(state.err) + '</div></div>'; wireRetry(); return; }
    if (!state.data) { main.innerHTML = '<div class="tt-card"><div class="tt-empty">Loading data…</div></div>'; return; }
    const sides = GROUPS.filter((g) => g.id !== 'finance');
    main.innerHTML =
      '<p class="tt-lede" style="margin:0 0 16px">Build one Excel workbook across the admin. The <b>period</b> scopes the Finance statement; Customer data &amp; Operations export in full. Each dataset becomes its own sheet, and Finance adds a summary cover sheet.</p>'
      + '<div class="tt-ge-layout">'
      + financeCard()
      + '<div class="tt-ge-side">' + sides.map(sideCard).join('') + '</div>'
      + '</div>'
      + footer();
    wire();
  }

  function footer() {
    const n = sheetCount();
    const fname = 'TrippinTravels-export-' + (curPeriod().tag || '') + '.xlsx';
    return '<div class="tt-ge-foot">'
      + '<div class="tt-ge-fmeta"><div class="tt-ge-fname">' + esc(fname) + '</div><div class="tt-sub">' + n + ' sheet' + (n === 1 ? '' : 's') + ' · Finance period: ' + esc(curPeriod().label) + '</div></div>'
      + '<div class="tt-ferr" id="ge-err"></div>'
      + '<button type="button" class="tt-btn prim" id="ge-go"' + (n ? '' : ' disabled') + '>' + svg(I.dbexport) + 'Generate workbook</button>'
      + '</div>';
  }
  function refreshFooter() { const f = main.querySelector('.tt-ge-foot'); if (f) f.outerHTML = footer(); wireFooter(); }

  // ---- wiring ----
  function wireRetry() { const b = main.querySelector('#ge-retry'); if (b) b.addEventListener('click', () => { state.err = null; state.data = null; render(); load(); }); }
  function wire() {
    main.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { state.period.mode = b.getAttribute('data-mode'); render(); }));
    main.querySelectorAll('[data-pd]').forEach((el) => el.addEventListener('change', () => { state.period[el.getAttribute('data-pd')] = el.value; render(); }));
    main.querySelectorAll('[data-ds]').forEach((cb) => cb.addEventListener('change', () => {
      const id = cb.getAttribute('data-ds'); if (cb.checked) state.ids.add(id); else state.ids.delete(id);
      syncGroupAll(); refreshFooter();
    }));
    const sm = main.querySelector('[data-summary]'); if (sm) sm.addEventListener('change', () => { state.summary = sm.checked; refreshFooter(); });
    main.querySelectorAll('[data-groupall]').forEach((cb) => cb.addEventListener('change', () => {
      const g = cb.getAttribute('data-groupall');
      DATASETS.filter((d) => d.group === g).forEach((d) => { if (cb.checked) state.ids.add(d.id); else state.ids.delete(d.id); });
      render();
    }));
    wireFooter();
  }
  function syncGroupAll() {
    GROUPS.forEach((g) => { const items = DATASETS.filter((d) => d.group === g.id); const all = items.every((d) => state.ids.has(d.id));
      const cb = main.querySelector('[data-groupall="' + g.id + '"]'); if (cb) cb.checked = all; });
  }
  function wireFooter() {
    const go = main.querySelector('#ge-go'); if (go) go.addEventListener('click', generate);
  }

  function generate() {
    const err = main.querySelector('#ge-err'); if (err) err.textContent = '';
    const period = curPeriod();
    if (state.period.mode === 'custom') {
      if (!period.from || !period.to) { if (err) err.textContent = 'Pick both a From and a To date.'; return; }
      if (period.from > period.to) { if (err) err.textContent = 'The From date must be on or before the To date.'; return; }
    }
    // stamp in IST (the business runs on India time), e.g. "2027-01-01 14:30 IST"
    period.generatedAt = new Date().toLocaleString('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).replace(',', '') + ' IST';
    const sheets = buildGlobalWorkbook({ ids: [...state.ids], summary: state.summary }, period, state.data);
    if (!sheets.length) { if (err) err.textContent = 'Pick at least one dataset (or the summary).'; return; }
    const go = main.querySelector('#ge-go'); if (go) { go.disabled = true; go.textContent = 'Preparing…'; }
    try {
      downloadBlob('TrippinTravels-export-' + (period.tag || '') + '.xlsx',
        new Blob([buildXlsx(sheets)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    } catch (e) {
      if (err) err.textContent = 'Could not build the workbook: ' + (e && e.message || e);
    }
    refreshFooter();
  }

  render();
  load();
}
