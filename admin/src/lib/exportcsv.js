// exportcsv.js — pure helpers behind the bookings CSV export. The column catalogs
// (what a user can tick), the row-building (data → cells), and the CSV encoding all
// live here so they can be unit-tested in Node. The drawer UI + download live in
// src/export/bookingexport.js. Money is emitted as plain integer rupees (no symbol,
// no thousands separators) so Excel treats the columns as numbers and can sum them;
// a null amount (a distance trip still pending) is left blank and flagged in Status.

// ---- CSV encoding ----
export function csvCell(v){
  if (v == null) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
// headers: string[]; rows: (string|number|null)[][] → RFC-4180 text (CRLF rows).
export function toCsv(headers, rows){
  return [headers, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
}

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
      col('balance', 'Balance', (r, h) => intOf(h.pending(r))),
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
      col('balance', 'Balance', (r, h) => { const a = carAmount(r); return a == null ? '' : Math.round(a - h.paid(r)); }),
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

// ---- top-level: pick chosen columns (in catalog order), build headers + data ----
// kind: 'travel' | 'car'; chosen: Set|array of column keys; rows: the booking rows to
// export; ctx: { carb?, payments? } (travel needs carb + payments, car needs payments).
export function buildExport(kind, chosen, rows, ctx){
  ctx = ctx || {};
  const set = chosen instanceof Set ? chosen : new Set(chosen || []);
  const sections = kind === 'travel' ? travelColumns() : carColumns();
  const h = kind === 'travel' ? travelHelpers(ctx) : carHelpers(ctx);
  const cols = [];
  sections.forEach(sec => sec.cols.forEach(c => { if (set.has(c.key)) cols.push(c); }));
  const headers = cols.map(c => c.label);
  const data = (rows || []).map(r => cols.map(c => { const v = c.get(r, h); return v == null ? '' : v; }));
  return { headers, data };
}
