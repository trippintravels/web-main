// globalexport.js — pure builder behind the Developer's Console → Global Export tab. Turns a
// dataset selection + a date period + the loaded admin data into the sheets of one .xlsx
// workbook (zipped by lib/xlsx.js). Each dataset reuses the per-screen column catalogs +
// row-building from exportdata.js; the Finance summary cover sheet reuses the authoritative
// recognition (dashlib.computeRangeFinance) and reimbursement engine (settlelib.rollForward),
// so the numbers match the dashboard and settlements exactly. No DOM / network here.
import { buildExportSheets, exportColumns } from '@/lib/exportdata.js';
import { computeRangeFinance } from '@/lib/dashlib.js';
import { carAmount, rollForward } from '@/lib/settlelib.js';

const nz = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// The exportable datasets, in workbook order. `group` drives the UI sections; `kind` selects
// the exportdata catalog; `dataKey` is the property on the loaded data object; `dateField` is
// the row's own date the period filter uses.
export const DATASETS = [
  { id: 'travel',    kind: 'travel',    group: 'finance',  label: 'Travel bookings', dataKey: 'travel',    dateField: 'start_date' },
  { id: 'car',       kind: 'car',       group: 'finance',  label: 'Car bookings',    dataKey: 'car',       dateField: 'start_date' },
  { id: 'payment',   kind: 'payment',   group: 'finance',  label: 'Payments',        dataKey: 'payments',  dateField: 'received_on' },
  { id: 'expense',   kind: 'expense',   group: 'finance',  label: 'Expenses',        dataKey: 'expenses',  dateField: 'date' },
  { id: 'traveller', kind: 'traveller', group: 'customer', label: 'Travellers',      dataKey: 'customers', dateField: 'created_at' },
  { id: 'enquiry',   kind: 'enquiry',   group: 'customer', label: 'Enquiries',       dataKey: 'enquiries', dateField: 'created_at' },
  { id: 'fleet',     kind: 'fleet',     group: 'ops',      label: 'Cars',            dataKey: 'cars',      dateField: 'created_at' },
  { id: 'driver',    kind: 'driver',    group: 'ops',      label: 'Drivers',         dataKey: 'drivers',   dateField: 'created_at' },
  { id: 'partner',   kind: 'partner',   group: 'ops',      label: 'Partners',        dataKey: 'users',     dateField: 'created_at' },
];

export const GROUPS = [
  { id: 'finance',  label: 'Finance' },
  { id: 'customer', label: 'Customer data' },
  { id: 'ops',      label: 'Operations' },
];

// last calendar day of a 'YYYY-MM'
function monthEnd(y, m) { return String(new Date(y, m, 0).getDate()).padStart(2, '0'); }
const MONF = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fmtDMY = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-'); return Number(d) + ' ' + (MONF[Number(m) - 1] || '').slice(0, 3) + ' ' + y; };

// Resolve a period selection to { from, to (YYYY-MM-DD, inclusive), label, tag (for the filename) }.
// mode 'month' needs {year, month(1-12)}, 'year' needs {year}, 'custom' needs {from, to}.
export function periodRange(mode, p) {
  p = p || {};
  if (mode === 'all') {
    return { from: '0000-01-01', to: '9999-12-31', label: 'All time', tag: 'all' };
  }
  if (mode === 'year') {
    const y = Number(p.year);
    return { from: y + '-01-01', to: y + '-12-31', label: 'Year ' + y, tag: String(y) };
  }
  if (mode === 'custom') {
    const from = String(p.from || '').slice(0, 10), to = String(p.to || '').slice(0, 10);
    return { from, to, label: (from ? fmtDMY(from) : '…') + ' – ' + (to ? fmtDMY(to) : '…'), tag: from + '_to_' + to };
  }
  // month (default)
  const y = Number(p.year), m = Number(p.month);
  const mm = String(m).padStart(2, '0');
  return { from: y + '-' + mm + '-01', to: y + '-' + mm + '-' + monthEnd(y, m), label: MONF[m - 1] + ' ' + y, tag: y + '-' + mm };
}

// Keep rows whose own date falls inside [from,to] (inclusive). A row with no date is dropped.
export function filterByPeriod(rows, dateField, from, to) {
  if (!from || !to) return rows.slice();
  return (rows || []).filter((r) => { const ds = r[dateField] ? String(r[dateField]).slice(0, 10) : null; return ds != null && ds >= from && ds <= to; });
}

// Attach the Travellers screen's computed `_` fields (revenue + booking counts) to customer rows,
// so the Travellers sheet matches that screen. All-time (the screen's basis), cancellations excluded.
export function attachTravellerStats(customers, travel, car) {
  const tc = {}, cc = {}, rev = {};
  (travel || []).forEach((b) => { if (b.customer_id != null) { tc[b.customer_id] = (tc[b.customer_id] || 0) + 1; if (!b.cancelled) rev[b.customer_id] = (rev[b.customer_id] || 0) + nz(b.booking_amount); } });
  (car || []).forEach((b) => { if (b.customer_id != null) { cc[b.customer_id] = (cc[b.customer_id] || 0) + 1; if (!b.cancelled) rev[b.customer_id] = (rev[b.customer_id] || 0) + (carAmount(b) || 0); } });
  return (customers || []).map((r) => ({ ...r, _travel: tc[r.id] || 0, _car: cc[r.id] || 0, _bookings: (tc[r.id] || 0) + (cc[r.id] || 0), _revenue: rev[r.id] || 0 }));
}

// Current (as-of-now, not period-bound) totals: outstanding customer balances + pending partner
// reimbursements (the settlement waterfall's carried claims, rolled past the last active month).
function asOfNow(data) {
  const travel = data.travel || [], car = data.car || [], payments = data.payments || [];
  const paidT = {}, paidC = {};
  payments.forEach((p) => { if (p.travel_booking_id) paidT[p.travel_booking_id] = (paidT[p.travel_booking_id] || 0) + nz(p.amount);
                            if (p.car_booking_id) paidC[p.car_booking_id] = (paidC[p.car_booking_id] || 0) + nz(p.amount); });
  let outT = 0, outC = 0;
  travel.forEach((b) => { if (b.cancelled) return; const due = nz(b.booking_amount) - (paidT[b.id] || 0); if (due > 0) outT += due; });
  // only standalone cars are separately receivable — own-trip cars are covered by their travel booking
  car.filter((c) => c.origin === 'standalone').forEach((c) => { if (c.cancelled) return; const a = carAmount(c); if (a == null) return; const due = a - (paidC[c.id] || 0); if (due > 0) outC += due; });
  // pending reimbursements: roll every active month forward (month far in the future → processes all)
  const st = rollForward(data, '9999-12');
  const sumClaims = (arr) => (arr || []).reduce((s, c) => s + nz(c.amount), 0);
  const reimburse = sumClaims(st.travel && st.travel.pending) + sumClaims(st.car && st.car.pending);
  return { outstanding: Math.round(outT + outC), outstandingTravel: Math.round(outT), outstandingCar: Math.round(outC), reimburse: Math.round(reimburse) };
}

// The Finance summary cover sheet: period P&L + as-of-now dues. Values are plain integer rupees
// (numbers) so Excel sums them; section/label rows are strings.
export function financeSummarySheet(data, period) {
  const f = computeRangeFinance(data, period.from, period.to);
  // expense breakdown within the period (by pot + by who paid)
  let travelExp = 0, carExp = 0, potPaid = 0, partnerPaid = 0;
  (data.expenses || []).forEach((e) => {
    const ds = e.date ? String(e.date).slice(0, 10) : null;
    if (ds == null || ds < period.from || ds > period.to) return;
    const amt = nz(e.amount);
    if (e.category === 'agency') travelExp += amt; else carExp += amt;
    if (e.paid_by_user_id != null) partnerPaid += amt; else potPaid += amt;
  });
  const dues = asOfNow(data);
  const cashOther = f.cashIn - f.cashTravel - f.cashCar;   // payments linked to neither (rare)
  const rows = [
    ["Trippin' Travels — Financial Summary", ''],
    ['Period', period.label],
    ['Generated', period.generatedAt || ''],
    ['', ''],
    ['CASH COLLECTED — payments received in the period', ''],
    ['  Travel booking payments', f.cashTravel],
    ['  Car booking payments', f.cashCar],
  ];
  if (cashOther) rows.push(['  Other / unlinked payments', cashOther]);
  rows.push(
    ['  = Cash collected (in)', f.cashIn],
    ['', ''],
    ['NET PROFIT — bookings fully paid in the period', ''],
    ['  Travel book', ''],
    ['    Gross (booking amount)', f.travelGross],
    ['    − Cost except car', -f.travelCostExceptCar],
    ['    − Car cost (paid to car book)', -f.travelCarCost],
    ['    − Commission', -f.travelCommission],
    ['    = Travel net', f.travelNet],
    ['  Car book (own-trip + standalone cars)', ''],
    ['    Gross (fare)', f.carGross],
    ['    − Commission', -f.carCommission],
    ['    − Toll', -f.carToll],
    ['    − Driver cost', -f.carDriver],
    ['    = Car net', f.carNet],
    ['  = Net profit (travel net + car net)', f.netProfit],
    ['', ''],
    ['EXPENSES — dated in the period', ''],
    ['  Travel pot', travelExp],
    ['  Car pot', carExp],
    ['  = Expenses (out)', f.expenses],
    ['      of which paid from pot', potPaid],
    ['      of which partner-paid (reimbursable)', partnerPaid],
    ['', ''],
    ['PROFIT & LOSS', ''],
    ['  Net profit', f.netProfit],
    ['  − Expenses (out)', -f.expenses],
    ['  = Net after expenses', f.netAfter],
    ['', ''],
    ['RECOGNISED IN THE PERIOD (fully-paid bookings)', ''],
    ['  Travel trips', f.recTravelCount],
    ['  Car bookings', f.recCarCount],
    ['', ''],
    ['AS OF TODAY (current, not period-bound)', ''],
    ['  Outstanding to receive (from customers)', dues.outstanding],
    ['    from travel bookings', dues.outstandingTravel],
    ['    from car bookings', dues.outstandingCar],
    ['  Pending partner reimbursements', dues.reimburse],
    ['', ''],
    ['Note', 'Cash-basis: a booking counts toward net profit in the period its final payment clears, so Cash collected (all payments received, incl. advances) differs from the fully-paid-booking net by timing. The travel book\u2019s "Car cost" is its internal transfer to the car book (it is part of the car book\u2019s gross), so only the combined Net profit is a true total. Outstanding & reimbursements are current totals across ALL bookings, independent of the selected period \u2014 use the "All" period to tie them to the booking sheets.'],
  );
  return { name: 'Summary', rows };
}

const keysFor = (kind) => exportColumns(kind).flatMap((s) => s.cols.map((c) => c.key)).filter((k) => k !== 'history');

function ctxFor(kind, data) {
  if (kind === 'travel') return { carb: data.car, payments: data.payments };
  if (kind === 'car') return { payments: data.payments };
  if (kind === 'payment') return { travel: data.travel, carb: data.car, payments: data.payments };
  if (kind === 'expense') return { users: data.users };
  return {};
}

// Map the summary's primitive [label, value] rows to styled cells (a light statement look: title,
// pastel section/total bands, money number format). financeSummarySheet stays primitive (and is
// unit-tested as such) — styling is applied here, at build time, by reading each row's label.
function styleSummarySheet(sheet) {
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  const rows = (sheet.rows || []).map((row, r) => {
    const label = row[0], val = row.length > 1 ? row[1] : '';
    const lt = String(label == null ? '' : label).trim();
    if (lt === '') return ['', ''];                                                   // spacer row
    if (r === 0) return [{ v: label, s: 'title' }, { v: val, s: 'title' }];           // document title
    if (label === 'Note') return [{ v: label, s: 'muted' }, { v: val, s: 'muted' }]; // footnote
    if (label === 'Period' || label === 'Generated') return [{ v: label, s: 'meta' }, { v: val, s: 'default' }];
    const blankVal = (val === '' || val == null);
    if (blankVal && !String(label).startsWith(' ')) return [{ v: label, s: 'section' }, { v: val, s: 'section' }]; // ALL-CAPS band
    if (blankVal) return [{ v: label, s: 'subhead' }, { v: val, s: 'subhead' }];      // indented sub-book header
    const total = lt.startsWith('= ');                                                // subtotal / total line
    const labCell = { v: label, s: total ? 'total' : 'default' };
    const valCell = num(val) ? { v: val, s: total ? 'moneyTotal' : 'money' } : { v: val, s: total ? 'total' : 'default' };
    return [labCell, valCell];
  });
  return { name: sheet.name, rows, header: false };
}

// Build the workbook sheets. selection = { ids: string[], summary: boolean }.
// Summary first (when on), then one sheet per selected dataset in DATASETS order, each filtered
// to the period by its own date and carrying its full column set.
export function buildGlobalWorkbook(selection, period, data) {
  const ids = selection && selection.ids ? selection.ids : [];
  const sheets = [];
  if (selection && selection.summary) sheets.push(styleSummarySheet(financeSummarySheet(data, period)));
  DATASETS.forEach((ds) => {
    if (!ids.includes(ds.id)) return;
    let rows = data[ds.dataKey] || [];
    if (ds.kind === 'traveller') rows = attachTravellerStats(rows, data.travel || [], data.car || []);
    // The period scopes only the Finance sheets (the financial statement). Customer data and
    // Operations are registries — they export in full, regardless of the chosen period.
    if (ds.group === 'finance') rows = filterByPeriod(rows, ds.dateField, period.from, period.to);
    buildExportSheets(ds.kind, keysFor(ds.kind), rows, ctxFor(ds.kind, data)).forEach((s) => sheets.push(s));
  });
  return sheets;
}
