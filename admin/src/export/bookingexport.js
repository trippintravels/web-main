// bookingexport.js — the "Export" flow shared by the Travel and Car booking screens.
// The Export button (left of New booking) calls promptBookingExport(), which opens the
// shared right-side drawer (openModal — same shell as the booking form and the PDF
// prompt) with: a row-scope choice (current filtered view vs. all bookings) and a
// column checklist, everything ticked by default. "Download CSV" builds the file from
// the chosen rows + columns (pure helpers in lib/exportcsv.js) and downloads it, the
// same way the PDF flow hands off a file.
import { get } from '@/api/client.js';
import { openModal } from '@/components/formmodal.js';
import { buildExport, toCsv, travelColumns, carColumns } from '@/lib/exportcsv.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const today = () => new Date().toISOString().slice(0, 10);

// Download a text blob as a file (a UTF-8 BOM so Excel reads ₹/→ and non-ASCII names).
function downloadCsv(filename, text){
  const blob = new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// kind: 'travel' | 'car'
// ctx: { all, view, carb?, payments? }
//   all  — every loaded booking row;  view — the current filtered/sorted rows on screen.
//   travel passes carb + payments (already loaded); car omits payments → fetched here.
export function promptBookingExport(kind, ctx){
  ctx = ctx || {};
  const sections = kind === 'travel' ? travelColumns() : carColumns();
  const label = kind === 'travel' ? 'travel' : 'car';
  const nView = (ctx.view || []).length, nAll = (ctx.all || []).length;

  const scope = (val, text, n, checked) =>
    '<label class="tt-check"><input type="radio" name="exp-scope" value="' + val + '"' + (checked ? ' checked' : '') + '><span>' + text + ' <span class="tt-hint">(' + n + ')</span></span></label>';

  const checklist = sections.map((sec, si) => '<div class="tt-pdfsec">'
    + '<label class="tt-pdfsec-h"><input type="checkbox" data-secall="' + si + '" checked><span>' + esc(sec.title) + '</span></label>'
    + sec.cols.map(c => '<label class="tt-pdfrow"><input type="checkbox" data-ck="' + esc(c.key) + '" checked><span class="tt-pdfk">' + esc(c.label) + '</span></label>').join('')
    + '</div>').join('');

  const body = '<p class="tt-fm-lead">Choose the rows and columns to export. Everything is selected by default. Downloads as a CSV you can open in Excel.</p>'
    + '<div class="tt-group"><h3>Rows</h3><span class="rule"></span></div>'
    + '<div class="tt-exp-scope">' + scope('view', 'Current view', nView, true) + scope('all', 'All bookings', nAll, false) + '</div>'
    + '<div class="tt-group"><h3>Columns</h3><span class="rule"></span></div>'
    + checklist;
  const footer = '<div class="tt-ferr" id="exp-err"></div>'
    + '<button type="button" class="tt-btn ghost" data-exp="cancel">Cancel</button>'
    + '<button type="button" class="tt-btn prim" data-exp="go">Download CSV</button>';

  const modal = openModal({ title: 'Export ' + label + ' bookings', body, footer });
  const ov = modal.el;

  // section "select all" mirrors into its column checkboxes
  ov.querySelectorAll('[data-secall]').forEach(sa => sa.addEventListener('change', () => {
    const sec = ov.querySelectorAll('.tt-pdfsec')[Number(sa.getAttribute('data-secall'))];
    sec.querySelectorAll('[data-ck]').forEach(cb => { cb.checked = sa.checked; });
  }));
  // a column change keeps its section header's tick in sync
  ov.querySelectorAll('.tt-pdfsec').forEach(sec => {
    const head = sec.querySelector('[data-secall]');
    sec.querySelectorAll('[data-ck]').forEach(cb => cb.addEventListener('change', () => {
      head.checked = Array.from(sec.querySelectorAll('[data-ck]')).every(x => x.checked);
    }));
  });

  ov.querySelector('[data-exp="cancel"]').addEventListener('click', () => modal.close());
  const err = ov.querySelector('#exp-err');
  const go = ov.querySelector('[data-exp="go"]');
  go.addEventListener('click', async () => {
    err.textContent = '';
    const chosen = Array.from(ov.querySelectorAll('[data-ck]:checked')).map(cb => cb.getAttribute('data-ck'));
    if (!chosen.length){ err.textContent = 'Pick at least one column to include.'; return; }
    const useAll = ov.querySelector('input[name="exp-scope"]:checked').value === 'all';
    const rows = useAll ? (ctx.all || []) : (ctx.view || []);
    if (!rows.length){ err.textContent = 'There are no bookings to export for this choice.'; return; }
    go.disabled = true; go.textContent = 'Preparing…';
    try {
      const payments = ctx.payments || (await get('payments')).data || [];
      const { headers, data } = buildExport(kind, chosen, rows, { carb: ctx.carb, payments });
      downloadCsv('TrippinTravels-' + label + '-bookings-' + today() + '.csv', toCsv(headers, data));
      modal.close();
    } catch (e){
      go.disabled = false; go.textContent = 'Download CSV';
      err.textContent = 'Could not build the export: ' + (e && e.message || e);
    }
  });
}
