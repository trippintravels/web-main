// bookingexport.js — the "Export" flow shared by the Travel/Car booking, Payments, Expenses
// and Travellers screens. The Export button (in the header, left of the primary action) calls
// promptBookingExport(), which opens the shared right-side drawer (openModal — same shell as
// the booking form and the PDF prompt) with: a row-scope choice (current filtered view vs. all
// rows) and a column checklist, everything ticked by default. "Download Excel" builds an .xlsx
// workbook from the chosen rows + columns (sheets from lib/exportdata.js, zipped by lib/xlsx.js)
// and hands it off as a file, the same way the PDF flow does.
import { get } from '@/api/client.js';
import { openModal } from '@/components/formmodal.js';
import { buildExportSheets, exportColumns } from '@/lib/exportdata.js';
import { buildXlsx } from '@/lib/xlsx.js';

// per-kind labels for the drawer title, scope text and filename.
const META = {
  travel:    { noun: 'travel bookings', file: 'travel-bookings' },
  car:       { noun: 'car bookings',    file: 'car-bookings' },
  payment:   { noun: 'payments',        file: 'payments' },
  expense:   { noun: 'expenses',        file: 'expenses' },
  traveller: { noun: 'travellers',      file: 'travellers' },
};

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const today = () => new Date().toISOString().slice(0, 10);

// Download binary data (the .xlsx workbook) as a file.
function downloadBlob(filename, blob){
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// kind: 'travel' | 'car' | 'payment' | 'expense' | 'traveller'
// ctx: { all, view, ...helperContext }
//   all  — every loaded row;  view — the current filtered/sorted rows on screen.
//   travel passes {carb, payments}; car passes {} (payments fetched here); payment passes
//   {travel, carb, payments:all}; expense passes {users}.
export function promptBookingExport(kind, ctx){
  ctx = ctx || {};
  const meta = META[kind] || META.car;
  const sections = exportColumns(kind);
  const nView = (ctx.view || []).length, nAll = (ctx.all || []).length;

  const scope = (val, text, n, checked) =>
    '<label class="tt-check"><input type="radio" name="exp-scope" value="' + val + '"' + (checked ? ' checked' : '') + '><span>' + text + ' <span class="tt-hint">(' + n + ')</span></span></label>';

  const checklist = sections.map((sec, si) => '<div class="tt-pdfsec">'
    + '<label class="tt-pdfsec-h"><input type="checkbox" data-secall="' + si + '" checked><span>' + esc(sec.title) + '</span></label>'
    + sec.cols.map(c => '<label class="tt-pdfrow"><input type="checkbox" data-ck="' + esc(c.key) + '" checked><span class="tt-pdfk">' + esc(c.label) + '</span></label>').join('')
    + '</div>').join('');

  const isTraveller = kind === 'traveller';
  const body = '<p class="tt-fm-lead">Choose the rows and columns to export. Everything is selected by default. Downloads as an Excel .xlsx workbook.</p>'
    + '<div class="tt-group"><h3>Rows</h3><span class="rule"></span></div>'
    + '<div class="tt-exp-scope">' + scope('view', 'Current view', nView, true) + scope('all', 'All ' + meta.noun, nAll, false) + '</div>'
    + '<div class="tt-group"><h3>Columns</h3><span class="rule"></span></div>'
    + (isTraveller ? '<p class="tt-fm-lead">The first sheet holds the traveller columns below. Tick <b>Booking History</b> (last item) to add a second sheet with every listed traveller’s full booking history (travel + car).</p>' : '')
    + checklist;
  const footer = '<div class="tt-ferr" id="exp-err"></div>'
    + '<button type="button" class="tt-btn ghost" data-exp="cancel">Cancel</button>'
    + '<button type="button" class="tt-btn prim" data-exp="go">Download Excel</button>';

  const modal = openModal({ title: 'Export ' + meta.noun, body, footer });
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
    // travellers: 'history' is a sheet toggle, not a column → need a real column too.
    if (isTraveller && !chosen.some(k => k !== 'history')){ err.textContent = 'Pick at least one traveller column to include.'; return; }
    const useAll = ov.querySelector('input[name="exp-scope"]:checked').value === 'all';
    const rows = useAll ? (ctx.all || []) : (ctx.view || []);
    if (!rows.length){ err.textContent = 'There is nothing to export for this choice.'; return; }
    go.disabled = true; go.textContent = 'Preparing…';
    try {
      // the car screen is the only one that doesn't already load payments → fetch them once.
      const payments = ctx.payments || (kind === 'car' ? ((await get('payments')).data || []) : undefined);
      // one .xlsx workbook for every kind: travellers get one/two sheets, the rest a single sheet.
      const sheets = buildExportSheets(kind, chosen, rows, { ...ctx, payments });
      downloadBlob('TrippinTravels-' + meta.file + '-' + today() + '.xlsx',
        new Blob([buildXlsx(sheets)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      modal.close();
    } catch (e){
      go.disabled = false; go.textContent = 'Download Excel';
      err.textContent = 'Could not build the export: ' + (e && e.message || e);
    }
  });
}
