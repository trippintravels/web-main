// exportdata.js — pure helpers behind the export feature (every screen exports to Excel
// .xlsx via lib/xlsx.js). The column catalogs (what a user can tick) and the row-building
// (data → sheet rows) live here so they can be unit-tested in Node. The drawer UI + the
// .xlsx download live in src/export/bookingexport.js. Money is emitted as plain integer
// rupees (a real number, no symbol or separators) so Excel treats the columns as numbers
// and can sum them; a null amount (a distance trip still pending) is left blank and flagged
// in Status. buildExportSheets() is the one entry point: it returns the sheet(s) for a kind.

// ---- shared money/compute (mirror the booking screens / dashlib exactly) ----
const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const intOf = (v) => { const n = num(v); return n == null ? '' : Math.round(n); };
const nz = (v) => num(v) || 0;

export function carAmount(c){
  if (c.pricing_type === 'distance') return (c.distance_km == null || c.distance_km === '') ? null : nz(c.base_fare) + num(c.distance_km) * nz(c.per_km_rate);
  return nz(c.flat_fare);
}
export function carNet(c){ const a = carAmount(c); return a == null ? null : a - nz(c.commission) - nz(c.toll) - nz(c.driver_cost); }

// travel two-pot breakdown (car_cost is the entered transfer price to the car pot;
// the car pot only exists when a fleet car is linked — an external car funds none).
function travelFigures(b, hasCar, toll, driverCost){
  const gross = nz(b.booking_amount), carCost = nz(b.car_cost);
  return {
    gross,
    travelGross: gross - carCost,
    travelNet: gross - nz(b.cost_except_car) - carCost - nz(b.commission),
    carGross: hasCar ? carCost : null,
    carNet: hasCar ? carCost - toll - driverCost : null,
  };
}

const carLabel = (r) => [r.make, r.model].filter(Boolean).join(' ') + (r.registration_no ? ' · ' + r.registration_no : '');

// ---- column catalogs: [{ title, cols: [{ key, label, get(row, h) }] }] ----
const col = (key, label, get) => ({ key, label, get });

export function travelColumns(){
  return [
    { title: 'Booking', cols: [
      col('display_id', 'Booking ID', r => r.display_id),
      col('status', 'Status', (r, h) => r.cancelled ? 'Cancelled' : (h.pending(r) <= 0 ? 'Paid' : 'Due')),
      col('customer_name', 'Customer', r => r.customer_name),
      col('customer_phone', 'Phone', r => r.customer_phone),
      col('start_date', 'Start date', r => r.start_date),
      col('end_date', 'End date', r => r.end_date),
      col('pax', 'Pax', r => intOf(r.pax)),
    ] },
    { title: 'Trip', cols: [
      col('itinerary', 'Itinerary', r => r.itinerary),
      col('addons', 'Add-ons', r => r.addons),
      col('exclusions', 'Exclusions', r => r.exclusions),
      col('comments', 'Comments', r => r.comments),
    ] },
    { title: 'Car', cols: [
      col('car_type', 'Car type', (r, h) => h.carType(r)),
      col('vehicle', 'Vehicle', (r, h) => h.vehicle(r)),
      col('car_driver', 'Car driver', (r, h) => h.carDriver(r)),
    ] },
    { title: 'Money', cols: [
      col('booking_amount', 'Gross', r => intOf(r.booking_amount)),
      col('cost_except_car', 'Cost except car', r => intOf(r.cost_except_car)),
      col('car_cost', 'Car cost', r => intOf(r.car_cost)),
      col('commission', 'Commission', r => intOf(r.commission)),
      col('toll', 'Car toll', (r, h) => intOf(h.lc(r) ? h.lc(r).toll : null)),
      col('driver_cost', 'Car driver cost', (r, h) => intOf(h.lc(r) ? h.lc(r).driver_cost : null)),
      col('travel_net', 'Travel net', (r, h) => intOf(h.fig(r).travelNet)),
      col('car_net', 'Car net', (r, h) => intOf(h.fig(r).carNet)),
      col('paid', 'Paid', (r, h) => intOf(h.paid(r))),
      col('balance', 'Balance', (r, h) => r.cancelled ? 0 : intOf(h.pending(r))),
      col('cancelled', 'Cancelled?', r => yesNo(r.cancelled)),
    ] },
    { title: 'Source & audit', cols: [
      col('vendor_name', 'Vendor', r => r.vendor_name),
      col('vendor_contact', 'Vendor contact', r => r.vendor_contact),
      col('cancel_reason', 'Cancel reason', r => r.cancel_reason),
      col('created_at', 'Created', r => r.created_at),
    ] },
  ];
}

export function carColumns(){
  return [
    { title: 'Booking', cols: [
      col('display_id', 'Booking ID', r => r.display_id),
      col('origin', 'Type', r => r.origin === 'travel' ? 'Travel-linked' : 'Standalone'),
      col('customer_name', 'Passenger', r => r.customer_name),
      col('customer_phone', 'Passenger phone', r => r.customer_phone),
      col('status', 'Status', (r, h) => r.cancelled ? 'Cancelled' : (carAmount(r) == null ? 'Amount pending' : (h.pending(r) <= 0 ? 'Paid' : 'Due'))),
      col('start_date', 'Start date', r => r.start_date),
      col('end_date', 'End date', r => r.end_date),
    ] },
    { title: 'Vehicle & trip', cols: [
      col('vehicle', 'Vehicle', r => carLabel(r)),
      col('driver', 'Driver', r => r.driver_name),
      col('duty_type', 'Duty type', r => r.duty_type),
      col('route', 'Route', r => r.route),
    ] },
    { title: 'Pricing', cols: [
      col('pricing_type', 'Pricing', r => r.pricing_type),
      col('flat_fare', 'Flat fare', r => r.pricing_type === 'distance' ? '' : intOf(r.flat_fare)),
      col('base_fare', 'Base fare', r => r.pricing_type === 'distance' ? intOf(r.base_fare) : ''),
      col('per_km_rate', 'Per-km rate', r => r.pricing_type === 'distance' ? intOf(r.per_km_rate) : ''),
      col('distance_km', 'Distance (km)', r => r.pricing_type === 'distance' ? intOf(r.distance_km) : ''),
      col('amount', 'Amount', r => { const a = carAmount(r); return a == null ? '' : Math.round(a); }),
    ] },
    { title: 'Money', cols: [
      col('commission', 'Commission', r => intOf(r.commission)),
      col('toll', 'Toll', r => intOf(r.toll)),
      col('driver_cost', 'Driver cost', r => intOf(r.driver_cost)),
      col('net', 'Net', r => { const n = carNet(r); return n == null ? '' : Math.round(n); }),
      col('paid', 'Paid', (r, h) => intOf(h.paid(r))),
      col('balance', 'Balance', (r, h) => { if (r.cancelled) return 0; const a = carAmount(r); return a == null ? '' : Math.round(a - h.paid(r)); }),
      col('cancelled', 'Cancelled?', r => yesNo(r.cancelled)),
    ] },
    { title: 'Source & audit', cols: [
      col('vendor_name', 'Vendor', r => r.vendor_name),
      col('vendor_contact', 'Vendor contact', r => r.vendor_contact),
      col('remarks', 'Remarks', r => r.remarks),
      col('cancel_reason', 'Cancel reason', r => r.cancel_reason),
      col('created_at', 'Created', r => r.created_at),
    ] },
  ];
}

export function paymentColumns(){
  return [
    { title: 'Payment', cols: [
      col('id', 'Payment ID', r => r.id),
      col('type', 'Type', (r, h) => h.isTravel(r) ? 'Travel' : 'Car'),
      col('received_on', 'Received on', r => r.received_on),
      col('amount', 'Amount', r => intOf(r.amount)),
      col('note', 'Note', r => r.note),
      col('created_at', 'Recorded', r => r.created_at),
    ] },
    { title: 'Booking', cols: [
      col('booking_id', 'Booking ID', (r, h) => { const b = h.booking(r); return b ? b.display_id : ''; }),
      col('customer', 'Customer / passenger', (r, h) => { const b = h.booking(r); return b ? b.customer_name : ''; }),
      col('phone', 'Phone', (r, h) => { const b = h.booking(r); return b ? b.customer_phone : ''; }),
      col('booking_amount', 'Booking amount', (r, h) => { const g = h.grossOf(r); return g == null ? '' : Math.round(g); }),
      col('booking_paid', 'Booking paid so far', (r, h) => intOf(h.paidOf(r))),
      col('booking_balance', 'Booking balance', (r, h) => { const p = h.pendingOf(r); return p == null ? '' : Math.round(p); }),
      col('booking_status', 'Booking status', (r, h) => {
        const b = h.booking(r); if (!b) return '';
        if (b.cancelled) return 'Cancelled';
        const g = h.grossOf(r); if (g == null) return 'Amount pending';
        return h.pendingOf(r) <= 0 ? 'Paid' : 'Due';
      }),
    ] },
  ];
}

export function expenseColumns(){
  return [
    { title: 'Expense', cols: [
      col('id', 'Expense ID', r => r.id),
      col('date', 'Date', r => r.date),
      col('amount', 'Amount', r => intOf(r.amount)),
      col('category', 'Category', r => r.category === 'agency' ? 'Travel' : 'Car'),
      col('pot', 'Pot', r => r.category === 'agency' ? 'Travel pot' : 'Car pot'),
      col('reason', 'Reason', r => r.reason),
      col('remarks', 'Remarks', r => r.remarks),
    ] },
    { title: 'Payment', cols: [
      col('paid_by', 'Paid by', (r, h) => h.payer(r)),
      col('paid_type', 'Payment type', r => r.paid_by_user_id != null ? 'Partner (reimbursed)' : 'From pot'),
      col('created_at', 'Recorded', r => r.created_at),
    ] },
  ];
}

// Travellers: the DETAILS section (tickable in the drawer). The revenue / booking counts
// are read from the precomputed `_` fields the Travellers screen attaches to each row, so
// the export matches the screen exactly. The booking-HISTORY sheet is fixed (not tickable),
// toggled by the 'history' item and built by buildTravellerSheets below.
export function travellerColumns(){
  return [
    { title: 'Traveller', cols: [
      col('name', 'Name', r => r.name),
      col('phone', 'Phone', r => r.phone),
      col('revenue', 'Revenue', r => intOf(r._revenue)),
      col('bookings', 'Bookings count', r => intOf(r._bookings)),
      col('travel_count', 'Travel bookings count', r => intOf(r._travel)),
      col('car_count', 'Car bookings count', r => intOf(r._car)),
      col('added', 'Added', r => r.created_at ? String(r.created_at).slice(0, 10) : ''),
      // not a details column — a toggle for the second (Booking history) sheet. Excluded from
      // the details sheet in buildTravellerSheets; the drawer shows it as the last checkbox.
      col('history', 'Booking History', () => ''),
    ] },
  ];
}

// ---- reference-data catalogs (Customer data + Operations groups of the Global Export) ----
const dateOnly = (v) => (v ? String(v).slice(0, 10) : '');
const yesNo = (v) => (v ? 'Yes' : 'No');

// Enquiries (public enquiry form submissions). ip / user_agent are omitted (noise + privacy).
export function enquiryColumns(){
  return [
    { title: 'Enquiry', cols: [
      col('id', 'Enquiry ID', r => r.display_id),
      col('received', 'Received', r => r.created_at || ''),
      col('name', 'Name', r => r.name),
      col('phone', 'Phone', r => r.phone),
      col('email', 'Email', r => r.email),
      col('intent', 'Intent', r => r.intent),
      col('destination', 'Destination', r => r.destination),
      col('message', 'Message', r => r.message),
      col('status', 'Status', r => r.status),
      col('email_sent', 'Email sent', r => yesNo(r.email_sent)),
      col('country', 'Country', r => r.country),
      col('note', 'Note', r => r.note),
    ] },
  ];
}
// Fleet cars (the `cars` endpoint joins make/model/body_type). Document-file keys are omitted.
export function fleetColumns(){
  return [
    { title: 'Car', cols: [
      col('make', 'Make', r => r.make),
      col('model', 'Model', r => r.model),
      col('body_type', 'Body type', r => r.body_type),
      col('registration_no', 'Registration', r => r.registration_no),
      col('insurance_expiry', 'Insurance expiry', r => dateOnly(r.insurance_expiry)),
      col('pollution_expiry', 'Pollution expiry', r => dateOnly(r.pollution_expiry)),
      col('fitness_expiry', 'Fitness expiry', r => dateOnly(r.fitness_expiry)),
      col('permit_expiry', 'Permit expiry', r => dateOnly(r.permit_expiry)),
      col('road_tax_expiry', 'Road-tax expiry', r => dateOnly(r.road_tax_expiry)),
      col('active', 'Active', r => yesNo(r.active)),
      col('added', 'Added', r => dateOnly(r.created_at)),
    ] },
  ];
}
export function driverColumns(){
  return [
    { title: 'Driver', cols: [
      col('name', 'Name', r => r.name),
      col('contact', 'Phone', r => r.contact),
      col('licence_no', 'Licence no', r => r.licence_no),
      col('licence_expiry', 'Licence expiry', r => dateOnly(r.licence_expiry)),
      col('active', 'Active', r => yesNo(r.active)),
      col('added', 'Added', r => dateOnly(r.created_at)),
    ] },
  ];
}
export function partnerColumns(){
  return [
    { title: 'Partner', cols: [
      col('name', 'Name', r => r.name),
      col('email', 'Email', r => r.email),
      col('phone', 'Phone', r => r.phone),
      col('active', 'Active', r => yesNo(r.active)),
      col('added', 'Added', r => dateOnly(r.created_at)),
    ] },
  ];
}

// ---- helper objects (closures over the loaded context) ----
function travelHelpers(ctx){
  const carb = ctx.carb || [], payments = ctx.payments || [];
  const lc = (r) => carb.find(c => c.origin === 'travel' && c.travel_booking_id === r.id) || null;
  const paid = (r) => payments.reduce((s, p) => s + (p.travel_booking_id === r.id ? (p.amount || 0) : 0), 0);
  const pending = (r) => (nz(r.booking_amount)) - paid(r);
  const carType = (r) => (r.car_included === 1 && lc(r)) ? 'Our own car'
    : (r.ext_car_no || r.ext_driver || r.ext_contact) ? 'External car' : 'No car';
  const vehicle = (r) => { const c = lc(r); if (r.car_included === 1 && c) return carLabel(c); return r.ext_car_no || ''; };
  const carDriver = (r) => { const c = lc(r); if (r.car_included === 1 && c) return c.driver_name || ''; return r.ext_driver || ''; };
  const fig = (r) => { const c = lc(r); const has = !!(r.car_included === 1 && c); return travelFigures(r, has, c ? nz(c.toll) : 0, c ? nz(c.driver_cost) : 0); };
  return { lc, paid, pending, carType, vehicle, carDriver, fig };
}
function carHelpers(ctx){
  const payments = ctx.payments || [];
  const paid = (r) => payments.reduce((s, p) => s + (p.car_booking_id === r.id ? (p.amount || 0) : 0), 0);
  const pending = (r) => { const a = carAmount(r); return a == null ? 0 : a - paid(r); };
  return { paid, pending };
}
// payments resolve their linked booking (travel or standalone car) for the detail columns;
// paid-so-far / balance sum over the FULL payments set (ctx.payments), not the exported subset.
function paymentHelpers(ctx){
  const travel = ctx.travel || [], carb = ctx.carb || [], payments = ctx.payments || [];
  const isTravel = (p) => !!p.travel_booking_id;
  const booking = (p) => isTravel(p) ? travel.find(b => b.id === p.travel_booking_id) : carb.find(c => c.id === p.car_booking_id);
  const grossOf = (p) => { const b = booking(p); if (!b) return null; return isTravel(p) ? nz(b.booking_amount) : carAmount(b); };
  const paidOf = (p) => { const b = booking(p); if (!b) return 0; const t = isTravel(p);
    return payments.reduce((s, x) => s + ((t ? x.travel_booking_id === b.id : x.car_booking_id === b.id) ? (x.amount || 0) : 0), 0); };
  const pendingOf = (p) => { const g = grossOf(p); return g == null ? null : g - paidOf(p); };
  return { isTravel, booking, grossOf, paidOf, pendingOf };
}
function expenseHelpers(ctx){
  const users = ctx.users || [];
  const userName = (id) => { const u = users.find(x => x.id === id); return u ? u.name : ('#' + id); };
  const payer = (e) => e.paid_by_user_id != null
    ? (e.paid_by_name || userName(e.paid_by_user_id))
    : (e.category === 'agency' ? 'Travel pot' : 'Car pot');
  return { payer };
}
// the traveller DETAILS + reference-data getters read fields straight off the row (no context).
function noHelpers(){ return {}; }

// The column catalog for a kind — single source of truth, shared by buildExport and the
// export drawer UI. kinds: travel | car | payment | expense | traveller | enquiry | fleet |
// driver | partner (the last four are reference-data sheets in the Global Export).
export function exportColumns(kind){
  return kind === 'travel' ? travelColumns()
    : kind === 'car' ? carColumns()
    : kind === 'payment' ? paymentColumns()
    : kind === 'expense' ? expenseColumns()
    : kind === 'traveller' ? travellerColumns()
    : kind === 'enquiry' ? enquiryColumns()
    : kind === 'fleet' ? fleetColumns()
    : kind === 'driver' ? driverColumns()
    : kind === 'partner' ? partnerColumns()
    : [];
}
const HELPERS = { travel: travelHelpers, car: carHelpers, payment: paymentHelpers, expense: expenseHelpers,
  traveller: noHelpers, enquiry: noHelpers, fleet: noHelpers, driver: noHelpers, partner: noHelpers };

// ---- top-level: pick chosen columns (in catalog order), build headers + data ----
// kind: 'travel' | 'car' | 'payment' | 'expense'; chosen: Set|array of column keys; rows: the
// rows to export; ctx carries the loaded context each kind's helpers need — travel: {carb,
// payments}; car: {payments}; payment: {travel, carb, payments(all)}; expense: {users}.
export function buildExport(kind, chosen, rows, ctx){
  ctx = ctx || {};
  const set = chosen instanceof Set ? chosen : new Set(chosen || []);
  const sections = exportColumns(kind);
  const h = (HELPERS[kind] || carHelpers)(ctx);
  const cols = [];
  sections.forEach(sec => sec.cols.forEach(c => { if (set.has(c.key)) cols.push(c); }));
  const headers = cols.map(c => c.label);
  const data = (rows || []).map(r => cols.map(c => { const v = c.get(r, h); return v == null ? '' : v; }));
  return { headers, data };
}

// the fixed booking-history table (travel + standalone car, newest first within each
// traveller, keyed back by Name + Phone). Returns { headers, data } with money as numbers.
function travellerHistoryTable(rows, ctx){
  const travel = ctx.travel || [], carb = ctx.carb || [], payments = ctx.payments || [];
  const paidT = (id) => payments.reduce((s, p) => s + (p.travel_booking_id === id ? (p.amount || 0) : 0), 0);
  const paidC = (id) => payments.reduce((s, p) => s + (p.car_booking_id === id ? (p.amount || 0) : 0), 0);
  const statusOf = (cancelled, amount, paid) => cancelled ? 'Cancelled'
    : amount == null ? 'Amount pending' : ((amount - paid) <= 0 ? 'Paid' : 'Due');
  const dateKey = (b) => (b.start_date || b.end_date || b.created_at || '');
  const byDateDesc = (a, b) => (dateKey(a) < dateKey(b) ? 1 : dateKey(a) > dateKey(b) ? -1 : 0);
  const headers = ['Traveller', 'Phone', 'Booking ID', 'Type', 'Start date', 'End date',
    'Details', 'Amount', 'Paid', 'Balance', 'Status', 'Recorded'];
  const data = [];
  rows.forEach(r => {
    travel.filter(b => b.customer_id === r.id).sort(byDateDesc).forEach(b => {
      const amount = nz(b.booking_amount), paid = paidT(b.id);
      data.push([r.name || '', r.phone || '', b.display_id, 'Travel', b.start_date || '', b.end_date || '',
        b.itinerary || '', Math.round(amount), Math.round(paid), Math.round(amount - paid),
        statusOf(b.cancelled, amount, paid), b.created_at || '']);
    });
    carb.filter(b => b.customer_id === r.id).sort(byDateDesc).forEach(b => {
      const amount = carAmount(b), paid = paidC(b.id);
      const dtl = [carLabel(b), (b.route || b.duty_type || '')].filter(Boolean).join(' · ');
      data.push([r.name || '', r.phone || '', b.display_id, 'Car', b.start_date || '', b.end_date || '',
        dtl, amount == null ? '' : Math.round(amount), Math.round(paid),
        amount == null ? '' : Math.round(amount - paid), statusOf(b.cancelled, amount, paid), b.created_at || '']);
    });
  });
  return { headers, data };
}

// Travellers export → the sheets for an .xlsx workbook (lib/xlsx.js zips them). Sheet 1
// "Travellers" (primary) is always present with the chosen detail columns; sheet 2 "Booking
// history" is added ONLY when the 'history' toggle is in `chosen`. rows: the traveller rows
// (with `_` fields); chosen: ticked keys incl. the 'history' toggle; ctx: { travel, carb, payments }.
export function buildTravellerSheets(chosen, rows, ctx){
  ctx = ctx || {};
  rows = rows || [];
  const keys = chosen instanceof Set ? [...chosen] : (chosen || []);
  const includeHistory = keys.includes('history');
  const details = buildExport('traveller', keys.filter(k => k !== 'history'), rows, ctx);
  const sheets = [{ name: 'Travellers', rows: [details.headers, ...details.data] }];
  if (includeHistory){
    const { headers, data } = travellerHistoryTable(rows, ctx);
    sheets.push({ name: 'Booking history', rows: [headers, ...data] });
  }
  return sheets;
}

// the worksheet name for each single-table kind (travellers name their own two sheets).
const SHEET_NAME = { travel: 'Travel bookings', car: 'Car bookings', payment: 'Payments', expense: 'Expenses',
  traveller: 'Travellers', enquiry: 'Enquiries', fleet: 'Cars', driver: 'Drivers', partner: 'Partners' };

// the one entry point the drawer calls: the .xlsx sheet(s) for a kind. Travellers get one or
// two sheets (details + optional booking history); every other kind is a single named sheet.
export function buildExportSheets(kind, chosen, rows, ctx){
  if (kind === 'traveller') return buildTravellerSheets(chosen, rows, ctx);
  const { headers, data } = buildExport(kind, chosen, rows, ctx);
  return [{ name: SHEET_NAME[kind] || 'Export', rows: [headers, ...data] }];
}
