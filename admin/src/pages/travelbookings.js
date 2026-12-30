// Travel bookings screen — the agency's package bookings. Each has customer +
// trip details, any number of Hotels Contact rows, money (gross booking_amount,
// FE net = booking_amount − cost_except_car − linked-car amount − commission),
// and optionally a fleet car (car_included → a linked car_bookings row, origin
// 'travel', sharing the parent T#). Net/pending/amounts are FE-computed.
// Cancelling a travel booking cascades the cancel to its linked car booking.
import { get, post, patch } from '@/api/client.js';
import { I, svg } from '@/components/icons.js';
import { sortField, wireSort, sortRows, SORT_OPTS, DEFAULT_SORT } from '@/components/sortui.js';
import { paginate, wirePagination } from '@/components/pagination.js';
import { promptBookingPdf } from '@/pdf/bookingpdf.js';
import { promptBookingExport } from '@/export/bookingexport.js';
import { formModal, syncFormModal } from '@/components/formmodal.js';
import { formatHouse } from '@/lib/datefmt.js';
import { wireCustomerLookup } from '@/lib/customerlookup.js';
import { launchWhatsApp, canWhatsApp } from '@/components/whatsapp.js';
import { bookingTemplate } from '@/lib/whatsapp.js';
const SORT_KEYS = { date: b => [b.start_date || b.end_date || '', b.end_date || b.start_date || ''], amount: b => b.booking_amount || 0 };

const esc = (s) => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const money = (n) => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const nowTs = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
// WhatsApp reach-out for a travel booking.
function waOpen(b){
  launchWhatsApp({
    phone: b.customer_phone,
    text: bookingTemplate(b, 'travel'),
    audit: { entity: 'travel_booking', entity_id: b.id, entity_label: b.display_id || null, to: b.customer_name || '' }
  });
}
// Always shown; DISABLED (greyed) when the customer has no phone, so the affordance is
// present everywhere (identical behaviour across all screens).
const waIconBtn = (id, ok) => '<button class="tt-abtn soft tt-wa-btn" data-wa="' + id + '"' + (ok ? '' : ' disabled') +
  ' title="' + (ok ? 'Message on WhatsApp' : 'No phone number to message on WhatsApp') + '" aria-label="Message on WhatsApp">' + svg(I.whatsapp, 'tt-wa-ic') + '</button> ';
// money/count columns are INTEGER (no floats/negatives); phone/contact = 10 digits (DB TEXT, UI rule).
const notWhole = (v) => { const n = num(v); return n != null && (!Number.isInteger(n) || n < 0); };
const DIGITS10 = /^\d{10}$/;
function wirePhoneInputs(main){
  main.querySelectorAll('[data-phone]').forEach(el => el.addEventListener('input', () => {
    const d = el.value.replace(/\D/g, '').slice(0, 15);
    if (el.value !== d) el.value = d;
  }));
}
const today = () => new Date().toISOString().slice(0, 10);
const fmtRange = (a, b) => [a, b].filter(Boolean).map(s => formatHouse(s) || s).join(' → ') || 'Dates TBD';
const DUTY = ['Local','Dooars','Hills','Airport','NJP','Others'];
const emptyFilters = () => ({ q:'', status:'', car:'', from:'', to:'' });

// Two-pot breakdown. car_cost is the entered transfer price travel pays its car
// pool (beside cost_except_car); the car's flat fare is locked to car_cost.
//   travel_gross = gross − car_cost
//   travel_net   = gross − cost_except_car − car_cost − commission   (→ travel pot)
//   car_gross    = car_cost
//   car_net      = car_cost − toll − driver_cost                     (→ car pot)
function figures(gross, costExceptCar, carCost, commission, car){
  const hasCar = !!car;
  const travelGross = gross - carCost;
  const travelNet = gross - costExceptCar - carCost - commission;
  const carGross = hasCar ? carCost : null;
  const carNet = hasCar ? carCost - (num(car.toll)||0) - (num(car.driver_cost)||0) : null;
  return { gross, hasCar, carCost, travelGross, travelNet, carGross, carNet };
}

export function renderTravelBookings(main){
  const state = { rows: null, carb: [], cars: [], drivers: [], payments: [], err: null,
                  form: null, detail: null, cancelId: null, filters: emptyFilters(), sort: DEFAULT_SORT(), expanded: false, page: 1, pageSize: 10 };
  const listReset = () => { state.page = 1; renderList(); };   // filters/sort changed → back to page 1
  const pagerCbs = { onPage: (n) => { state.page = n; renderList(); }, onPageSize: (n) => { state.pageSize = n; state.page = 1; renderList(); } };
  let hid = 0;  // transient hotel-row ids

  function load(){
    state.rows = null; state.err = null; render();
    Promise.all([get('travel-bookings'), get('car-bookings'), get('cars'), get('drivers'), get('payments')])
      .then(([t, cb, c, d, p]) => { state.rows = t.data; state.carb = cb.data; state.cars = c.data; state.drivers = d.data; state.payments = p.data; render(); })
      .catch(e => { state.err = e.message || 'Could not load'; render(); });
  }

  // ---- derived maps ----
  const linkedCar = (tid) => state.carb.find(c => c.origin === 'travel' && c.travel_booking_id === tid) || null;
  const paidFor = (tid) => state.payments.reduce((s, p) => s + (p.travel_booking_id === tid ? (p.amount || 0) : 0), 0);
  const grossOf = (b) => num(b.booking_amount) || 0;
  // a travel-linked car's fare is locked to the booking's car_cost (flat)
  const travelCar = (lc, carCost) => lc ? Object.assign({}, lc, { pricing_type:'flat', flat_fare: carCost }) : null;
  const figsOf = (b) => figures(grossOf(b), num(b.cost_except_car)||0, num(b.car_cost)||0, num(b.commission)||0, travelCar(linkedCar(b.id), num(b.car_cost)||0));

  // ---------- form ----------
  const opt = (v, label, sel) => '<option value="' + esc(v) + '"' + (String(sel) === String(v) ? ' selected' : '') + '>' + esc(label) + '</option>';
  function fin(label, name, val, { type='text', ph='', attr='f', hint='', extra='' } = {}){
    return '<label class="tt-field"><span>' + label + (hint ? ' <span class="tt-hint">' + hint + '</span>' : '') + '</span>' +
      '<input type="' + type + '" data-' + attr + '="' + name + '" value="' + esc(val == null ? '' : val) + '"' +
      (type === 'number' ? ' min="0" step="1" inputmode="numeric"' : '') + (ph ? ' placeholder="' + esc(ph) + '"' : '') + (extra ? ' ' + extra : '') + '></label>';
  }
  function carSelect(sel){
    const list = state.cars.filter(c => c.active || String(c.id) === String(sel));
    return '<label class="tt-field"><span>Car</span><select data-cf="car_id"><option value="">Select car…</option>' +
      list.map(c => opt(c.id, [c.make, c.model].filter(Boolean).join(' ') + (c.registration_no ? ' · ' + c.registration_no : ''), sel)).join('') + '</select></label>';
  }
  function driverSelect(sel){
    const list = state.drivers.filter(d => d.active || String(d.id) === String(sel));
    return '<label class="tt-field"><span>Driver</span><select data-cf="driver_id"><option value="">No driver</option>' +
      list.map(d => opt(d.id, d.name, sel)).join('') + '</select></label>';
  }
  function hotelRows(){
    const rows = (state.form.hotels || []).map(h =>
      '<div class="tt-hotelrow" data-hrow="' + h._id + '">' +
        '<input type="text" data-hf="' + h._id + ':hotel_name" value="' + esc(h.hotel_name || '') + '" placeholder="Hotel name">' +
        '<input type="text" data-hf="' + h._id + ':location" value="' + esc(h.location || '') + '" placeholder="Location">' +
        '<input type="text" data-hf="' + h._id + ':contact" value="' + esc(h.contact || '') + '" placeholder="10-digit mobile" inputmode="numeric" data-phone>' +
        '<button class="tt-dbtn danger" data-hdel="' + h._id + '" title="Remove" aria-label="Remove">' + svg(I.trash) + '</button>' +
      '</div>').join('');
    return (rows || '<div class="tt-asub" style="padding:6px 0;">No hotels added.</div>') +
      '<div class="tt-factions" style="justify-content:flex-start;margin-top:4px;"><button class="tt-btn ghost" id="tb-addhotel">' + svg(I.plus) + 'Add hotel</button></div>';
  }
  function carBlock(f){
    const c = f.car || {};
    // pricing is locked to Flat and the fare mirrors the entered Car cost
    return '<div class="tt-fgrid">' +
        carSelect(c.car_id) + driverSelect(c.driver_id) +
        fin('Car start', 'start_date', c.start_date, { type:'date', attr:'cf' }) +
        fin('Car end', 'end_date', c.end_date, { type:'date', attr:'cf' }) +
        '<label class="tt-field"><span>Duty type</span><select data-cf="duty_type"><option value="">Duty type…</option>' + DUTY.map(x => opt(x, x, c.duty_type)).join('') + '</select></label>' +
        fin('Route', 'route', c.route, { ph:'e.g. NJP → Gangtok', attr:'cf' }) +
        '<label class="tt-field"><span>Pricing</span><select data-cf="pricing_type" disabled><option value="flat" selected>Flat</option></select></label>' +
        '<label class="tt-field"><span>Flat fare <span class="tt-hint">(= car cost)</span></span><input type="number" data-cf="flat_fare" value="' + esc(num(f.car_cost) || 0) + '" disabled><span class="tt-hint">Fill below</span></label>' +
        fin('Toll', 'toll', c.toll, { type:'number', ph:'₹', attr:'cf' }) +
        fin('Driver cost', 'driver_cost', c.driver_cost, { type:'number', ph:'₹', attr:'cf' }) +
      '</div>';
  }
  // car cost is dropped entirely when no car is attached (car type "none")
  const carCostOf = (f) => f.carType === 'none' ? 0 : (num(f.car_cost) || 0);
  function carTypeOption(val, label, sel){
    return '<label class="tt-check"><input type="radio" name="tb-cartype" value="' + val + '"' + (sel === val ? ' checked' : '') + '>' + label + '</label>';
  }
  // external (non-fleet / vendor) car — descriptive fields only, no pot/pricing math
  function externalCarBlock(f){
    return '<div class="tt-fgrid">' +
        fin('Driver', 'ext_driver', f.ext_driver, { ph:'Driver name' }) +
        fin('Car no.', 'ext_car_no', f.ext_car_no, { ph:'e.g. WB73U8875' }) +
        fin('Contact', 'ext_contact', f.ext_contact, { ph:'10-digit mobile', extra:'inputmode="numeric" data-phone' }) +
      '</div>';
  }
  function bookingForm(f){
    const carCost = carCostOf(f);
    const fig = figures(grossOf(f), num(f.cost_except_car)||0, carCost, num(f.commission)||0, f.carType === 'own' ? travelCar(f.car, carCost) : null);
    const mv = (v) => v == null ? 'Pending' : money(v);
    const item = (k, id, v, cls) => '<div><span class="tt-cbsum-k">' + k + '</span><span class="tt-cbsum-v' + (cls ? ' ' + cls : '') + '" id="' + id + '">' + v + '</span></div>';
    const preview = '<div class="tt-cbsum" id="tb-preview">' +
      item('Gross', 'tb-gross', money(fig.gross)) +
      item('Travel gross', 'tb-tgross', money(fig.travelGross)) +
      item('Travel net', 'tb-tnet', mv(fig.travelNet), 'pot') +
      (fig.hasCar ? item('Car gross', 'tb-cgross', mv(fig.carGross)) : '') +
      (fig.hasCar ? item('Car net', 'tb-cnet', mv(fig.carNet), 'pot') : '') + '</div>';
    const title = (f.id ? 'Edit travel booking' + (f.display_id ? ' · ' + esc(f.display_id) : '') : 'New travel booking');
    const body =
      '<div class="tt-custsec">' +
        '<div class="tt-fgrid">' +
          fin('Customer phone', 'customer_phone', f.customer_phone, { ph:'10-digit mobile', extra:'inputmode="numeric" data-phone' }) +
          fin('Customer name', 'customer_name', f.customer_name, { ph:'Traveller' }) +
        '</div>' +
        '<div class="tt-asub tt-custhint" id="tb-custhint"></div>' +
      '</div>' +
      '<div class="tt-fgrid">' +
        fin('Start date', 'start_date', f.start_date, { type:'date' }) +
        fin('End date', 'end_date', f.end_date, { type:'date' }) +
        fin('Pax', 'pax', f.pax, { type:'number' }) +
        fin('Itinerary', 'itinerary', f.itinerary, { ph:'e.g. Darjeeling–Sikkim' }) +
        fin('Add-ons', 'addons', f.addons) +
        fin('Exclusions', 'exclusions', f.exclusions) +
      '</div>' +
      '<div class="tt-group"><h3>Hotels contact</h3><span class="rule"></span></div>' + hotelRows() +
      '<div class="tt-group"><h3>Car</h3><span class="rule"></span></div>' +
      '<div class="tt-radiorow" style="display:flex;flex-wrap:wrap;gap:6px 18px;margin:2px 0 10px;">' +
        carTypeOption('own', 'Our own car', f.carType) +
        carTypeOption('external', 'External car', f.carType) +
        carTypeOption('none', 'No car', f.carType) +
      '</div>' +
      (f.carType === 'own' ? carBlock(f) : f.carType === 'external' ? externalCarBlock(f) : '') +
      '<div class="tt-group"><h3>Money</h3><span class="rule"></span></div>' +
      '<div class="tt-fgrid">' +
        fin('Booking amount', 'booking_amount', f.booking_amount, { type:'number', ph:'₹ gross' }) +
        fin('Cost except car', 'cost_except_car', f.cost_except_car, { type:'number', ph:'₹' }) +
        (f.carType !== 'none' ? fin('Car cost', 'car_cost', f.car_cost, { type:'number', ph:'₹', hint: f.carType === 'own' ? '(paid to car pot)' : '(paid to vendor)' }) : '') +
        fin('Commission', 'commission', f.commission, { type:'number', ph:'₹' }) +
        fin('Vendor', 'vendor_name', f.vendor_name, { ph:'Referral source' }) +
        fin('Vendor contact', 'vendor_contact', f.vendor_contact, { ph:'10-digit mobile', extra:'inputmode="numeric" data-phone' }) +
        fin('Comments', 'comments', f.comments) +
      '</div>' +
      preview +
      (f.id ? '' :
        '<div class="tt-group"><h3>Advance <span class="tt-hint">— optional total, saved as a payment</span></h3><span class="rule"></span></div>' +
        '<div class="tt-fgrid">' +
          fin('Total advance', 'advance', f.advance, { type:'number', ph:'₹' }) +
          fin('Advance date', 'advance_date', f.advance_date || today(), { type:'date' }) +
        '</div>');
    const footer =
      '<div class="tt-ferr" id="tb-ferr"></div>' +
      '<button class="tt-btn ghost" id="tb-cancel">Cancel</button>' +
      '<button class="tt-btn prim" id="tb-save">' + (f.id ? 'Save' : 'Create booking') + '</button>';
    return formModal({ title, body, footer, wide: true });
  }

  // ---------- filters ----------
  function filterBar(){
    const f = state.filters;
    const carMap = {};
    state.rows.forEach(b => { const c = linkedCar(b.id); if (c && c.car_id != null && !carMap[c.car_id]) carMap[c.car_id] = [c.make, c.model].filter(Boolean).join(' ') + (c.registration_no ? ' · ' + c.registration_no : ''); });
    const carOpts = '<option value="">Any car</option>' + opt('none', 'No fleet car', f.car) + Object.keys(carMap).map(id => opt(id, carMap[id], f.car)).join('');
    const ctrl = {
      from:   '<label class="tt-field"><span>From date</span><input type="date" data-flt="from" value="' + esc(f.from) + '"></label>',
      to:     '<label class="tt-field"><span>To date</span><input type="date" data-flt="to" value="' + esc(f.to) + '"></label>',
      status: '<label class="tt-field"><span>Status</span><select data-flt="status"><option value="">All status</option>' + opt('active','Active',f.status) + opt('paid','Paid',f.status) + opt('pending','Pending',f.status) + opt('cancelled','Cancelled',f.status) + '</select></label>',
      q:      '<label class="tt-field tt-fltwide"><span>Search</span><input type="text" data-flt="q" value="' + esc(f.q) + '" placeholder="Customer, T#, phone, itinerary…"></label>',
      car:    '<label class="tt-field"><span>Fleet car</span><select data-flt="car">' + carOpts + '</select></label>',
    };
    const hiddenActive = ['car'].filter(k => f[k]).length;
    const anyActive = Object.values(f).some(Boolean);
    // search is always visible (leftmost, before Sort by); the fleet-car filter flows in when expanded
    let items = ctrl.q + sortField(SORT_OPTS, state.sort) + ctrl.from + ctrl.to + ctrl.status;
    if (state.expanded) items += ctrl.car;
    items += '<button class="tt-abtn soft tt-fmorebtn" id="tb-expand">' + (state.expanded ? 'Fewer filters' : 'More filters' + (hiddenActive ? ' (' + hiddenActive + ')' : '')) + '</button>';
    items += '<button class="tt-abtn soft tt-fmorebtn" id="tb-clear"' + (anyActive ? '' : ' disabled') + '>Reset filters</button>';
    return '<div class="tt-cbfilters"><div class="tt-fhdr">Filters <span class="tt-asub" id="tb-count"></span></div><div class="tt-fbar">' + items + '</div></div>';
  }
  function matches(b){
    const f = state.filters;
    if (f.q){ const hay = [b.display_id, b.customer_name, b.customer_phone, b.itinerary, b.vendor_name, b.addons, b.exclusions, b.comments, b.cancel_reason].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(f.q.toLowerCase())) return false; }
    if (f.car){ const c = linkedCar(b.id);
      if (f.car === 'none'){ if (c) return false; } else if (!c || String(c.car_id) !== f.car) return false; }
    if (f.status){
      const pend = grossOf(b) - paidFor(b.id);
      if (f.status === 'active' && b.cancelled) return false;
      if (f.status === 'cancelled' && !b.cancelled) return false;
      if (f.status === 'paid' && (b.cancelled || pend > 0)) return false;
      if (f.status === 'pending' && (b.cancelled || pend <= 0)) return false;
    }
    if (f.from || f.to){
      const s = (b.start_date || b.end_date), e = (b.end_date || b.start_date);
      if (!s && !e) return false;
      if (f.from && (e || s) < f.from) return false;
      if (f.to && (s || e) > f.to) return false;
    }
    return true;
  }

  // ---------- list ----------
  function rowHtml(b){
    const cancelled = !!b.cancelled;
    const gross = grossOf(b), paid = paidFor(b.id), pend = gross - paid;
    const car = linkedCar(b.id);
    const fig = figsOf(b);
    const mv = (v) => v == null ? 'pending' : money(v);
    const payPill = cancelled ? '<span class="tt-badge done">Cancelled</span>'
      : (pend <= 0 ? '<span class="tt-badge ok">Paid</span>' : '<span class="tt-badge wait">' + money(pend) + ' due</span>');
    const money2 = '<div class="tt-cbamt-v">' + money(gross) + '</div>' +
      '<div class="tt-cbamt-net">travel net ' + mv(fig.travelNet) + '</div>' +
      (fig.hasCar ? '<div class="tt-cbamt-net">car net ' + mv(fig.carNet) + '</div>' : '');
    const actBtns = waIconBtn(b.id, canWhatsApp(b.customer_phone)) +
      '<button class="tt-abtn soft" data-pdf="' + b.id + '" title="Download booking PDF">PDF</button>' +
      ' <button class="tt-abtn soft" data-edit="' + b.id + '">Edit</button>' +
      (cancelled ? ' <button class="tt-abtn soft" data-restore="' + b.id + '">Restore</button>'
                 : ' <button class="tt-abtn danger" data-cancel="' + b.id + '">Cancel</button>');
    const sub = [b.customer_phone, b.itinerary, (cancelled && b.cancel_reason ? 'Reason: ' + b.cancel_reason : '')].filter(Boolean).join(' · ');
    const row = '<tr data-rowopen="' + b.id + '" class="tt-row-click' + (cancelled ? ' tt-row-off' : '') + '">' +
        '<td>' +
          '<div class="tt-who">' + esc(b.customer_name || 'Traveller') +
            ' <span class="tt-type travel">' + esc(b.display_id) + '</span>' +
            (car ? ' <span class="tt-type car">Car ' + esc(car.registration_no || '') + '</span>' : '') + '</div>' +
          (sub ? '<div class="tt-cellsub" title="' + esc(sub) + '">' + esc(sub) + '</div>' : '') +
        '</td>' +
        '<td class="tt-tdates">' + esc(fmtRange(b.start_date, b.end_date)) + '</td>' +
        '<td class="tt-tnum">' + (b.pax ? esc(b.pax) : '—') + '</td>' +
        '<td class="tt-tnum"><div class="tt-cbamt' + (cancelled ? ' off' : '') + '">' + money2 + '</div></td>' +
        '<td>' + payPill + '</td>' +
        '<td class="tt-tact">' + actBtns + '</td>' +
      '</tr>';
    return row + (state.cancelId === b.id ? '<tr class="tt-rowx"><td colspan="6">' + cancelPanel(b) + '</td></tr>' : '');
  }
  function cancelPanel(b){
    const car = linkedCar(b.id);
    return '<div class="tt-delpanel">' +
      '<div class="tt-delpanel-hd">Cancel booking ' + esc(b.display_id) + '?</div>' +
      '<div class="tt-asub">It stays on record but drops out of revenue, pending and the split pot' + (car ? ', and its linked car booking is cancelled too' : '') + '. You can restore it later.</div>' +
      '<label class="tt-field" style="max-width:360px;"><span>Reason</span><input type="text" id="tbx-reason" placeholder="Why it was cancelled"></label>' +
      '<div class="tt-ferr" id="tbx-err"></div>' +
      '<div class="tt-factions" style="justify-content:flex-start;"><button class="tt-abtn soft" data-cxcancel="' + b.id + '">Keep booking</button>' +
      '<button class="tt-abtn danger" data-cxok="' + b.id + '">Cancel booking</button></div></div>';
  }
  // ---------- detail drawer (click a row → view-all → morph in place to edit / cancel) ----------
  // One drawer, three modes: 'detail' (all fields + actions), 'cancel' (reason step), and
  // the edit form (which is state.form, opened from here with a _returnDetail crumb so its
  // Cancel button morphs back here). All share the .tt-fm shell, so re-renders don't flash.
  const carName = (id) => { const c = state.cars.find(x => String(x.id) === String(id)); return c ? ([c.make, c.model].filter(Boolean).join(' ') + (c.registration_no ? ' · ' + c.registration_no : '')) : null; };
  const driverName = (id) => { const d = state.drivers.find(x => String(x.id) === String(id)); return d ? d.name : null; };
  const dl = (pairs) => '<div class="tt-dl">' + pairs.filter(Boolean).map(([k, v]) => {
    const blank = (v == null || v === '');
    return '<div class="k">' + esc(k) + '</div><div class="v' + (blank ? ' muted' : '') + '">' + (blank ? '—' : esc(v)) + '</div>';
  }).join('') + '</div>';
  function detailBody(b){
    const cancelled = !!b.cancelled;
    const gross = grossOf(b), paid = paidFor(b.id), pend = gross - paid;
    const c = b.car_booking;                         // linked fleet car (GET /:id)
    const carCost = num(b.car_cost) || 0;
    const fig = figures(gross, num(b.cost_except_car)||0, carCost, num(b.commission)||0, travelCar(c, carCost));
    const mv = (v) => v == null ? 'Pending' : money(v);
    const payPill = cancelled ? '<span class="tt-badge done">Cancelled</span>'
      : (pend <= 0 ? '<span class="tt-badge ok">Paid</span>' : '<span class="tt-badge wait">' + money(pend) + ' due</span>');
    const top = '<div class="tt-dtop">' + payPill +
      (c ? ' <span class="tt-type car">Car ' + esc(c.registration_no || carName(c.car_id) || '') + '</span>' : '') +
      (cancelled && b.cancel_reason ? ' <span class="tt-cellsub" style="max-width:none;">Reason: ' + esc(b.cancel_reason) + '</span>' : '') + '</div>';
    const trip = dl([
      ['Customer', b.customer_name], ['Phone', b.customer_phone],
      ['Dates', fmtRange(b.start_date, b.end_date)], ['Pax', b.pax],
      ['Itinerary', b.itinerary], ['Add-ons', b.addons], ['Exclusions', b.exclusions],
    ]);
    const hotels = (b.hotels && b.hotels.length)
      ? b.hotels.map(h => '<div class="tt-dhotel"><div class="hn">' + esc(h.hotel_name || 'Hotel') + '</div>' +
          '<div class="hs">' + esc([h.location, h.contact].filter(Boolean).join(' · ') || '—') + '</div></div>').join('')
      : '<div class="tt-asub" style="padding:6px 0;">No hotels added.</div>';
    let carView;
    if (c){
      carView = dl([
        ['Type', 'Our own car'], ['Car', carName(c.car_id)], ['Driver', driverName(c.driver_id)],
        ['Car dates', (c.start_date || c.end_date) ? fmtRange(c.start_date, c.end_date) : null],
        ['Duty', c.duty_type], ['Route', c.route],
        ['Toll', c.toll != null ? money(c.toll) : null], ['Driver cost', c.driver_cost != null ? money(c.driver_cost) : null],
      ]);
    } else if (b.ext_driver || b.ext_car_no || b.ext_contact || carCost){
      carView = dl([['Type', 'External car'], ['Driver', b.ext_driver], ['Car no.', b.ext_car_no], ['Contact', b.ext_contact]]);
    } else {
      carView = '<div class="tt-asub" style="padding:6px 0;">No car attached.</div>';
    }
    const moneyDl = dl([
      ['Booking amount', money(gross)], ['Cost except car', money(num(b.cost_except_car)||0)],
      (carCost ? ['Car cost', money(carCost)] : null), ['Commission', money(num(b.commission)||0)],
      ['Vendor', b.vendor_name], ['Vendor contact', b.vendor_contact], ['Comments', b.comments],
    ]);
    const item = (k, v, cls) => '<div><span class="tt-cbsum-k">' + k + '</span><span class="tt-cbsum-v' + (cls ? ' ' + cls : '') + '">' + v + '</span></div>';
    const breakdown = '<div class="tt-cbsum">' +
      item('Gross', money(fig.gross)) + item('Travel gross', money(fig.travelGross)) + item('Travel net', mv(fig.travelNet), 'pot') +
      (fig.hasCar ? item('Car gross', mv(fig.carGross)) : '') + (fig.hasCar ? item('Car net', mv(fig.carNet), 'pot') : '') + '</div>';
    const payDl = dl([['Paid', money(paid)], ['Pending', money(pend <= 0 ? 0 : pend)]]);
    return top +
      '<div class="tt-group"><h3>Customer & trip</h3><span class="rule"></span></div>' + trip +
      '<div class="tt-group"><h3>Hotels contact</h3><span class="rule"></span></div>' + hotels +
      '<div class="tt-group"><h3>Car</h3><span class="rule"></span></div>' + carView +
      '<div class="tt-group"><h3>Money</h3><span class="rule"></span></div>' + moneyDl + breakdown +
      '<div class="tt-group"><h3>Payments</h3><span class="rule"></span></div>' + payDl;
  }
  function detailFooter(b){
    return '<div class="tt-ferr" id="tbd-err"></div>' +
      '<button type="button" class="tt-btn ghost" id="tbd-wa"' + (canWhatsApp(b.customer_phone) ? '' : ' disabled title="No phone number to message on WhatsApp"') + '>' + svg(I.whatsapp, 'tt-wa-ic') + ' WhatsApp</button>' +
      (b.cancelled
        ? '<button class="tt-btn ghost" id="tbd-restore">Restore booking</button>'
        : '<button class="tt-btn ghost" id="tbd-cancel" style="color:var(--tt-bad);">Cancel booking</button>') +
      '<button class="tt-btn prim" id="tbd-edit">Edit</button>';
  }
  function cancelStepBody(b){
    const c = b.car_booking;
    return '<div class="tt-asub" style="font-size:14px;color:var(--tt-ink);font-weight:650;margin-bottom:4px;">Cancel booking ' + esc(b.display_id || '') + '?</div>' +
      '<div class="tt-asub">It stays on record but drops out of revenue, pending and the split pot' + (c ? ', and its linked car booking is cancelled too' : '') + '. You can restore it later.</div>' +
      '<label class="tt-field" style="margin-top:12px;"><span>Reason</span><input type="text" id="tbx-reason" placeholder="Why it was cancelled"></label>' +
      '<div class="tt-ferr" id="tbx-err"></div>';
  }
  function cancelStepFooter(){
    return '<button class="tt-btn ghost" id="tbdx-keep">Keep booking</button>' +
      '<button class="tt-btn prim" id="tbdx-ok" style="background:var(--tt-bad);">Cancel booking</button>';
  }
  function detailDrawer(d){
    const b = d.data;
    if (d.err) return formModal({ title: 'Booking', body: '<div class="tt-empty" style="color:var(--tt-bad)">' + esc(d.err) + '</div>', footer: '', wide: true });
    if (!b) return formModal({ title: 'Booking', body: '<div class="tt-empty">brewing…</div>', footer: '', wide: true });
    if (d.mode === 'cancel') return formModal({ title: 'Cancel booking' + (b.display_id ? ' · ' + esc(b.display_id) : ''), body: cancelStepBody(b), footer: cancelStepFooter(), wide: true });
    return formModal({ title: esc(b.customer_name || 'Booking') + (b.display_id ? ' · ' + esc(b.display_id) : ''), body: detailBody(b), footer: detailFooter(b), wide: true });
  }
  // fetch the full booking (hotels + linked car), then re-render the drawer in place
  function openDetail(id){
    state.form = null; state.cancelId = null;
    state.detail = { id, data: null, mode: 'detail', err: null };
    render();
    get('travel-bookings/' + id)
      .then(r => { if (state.detail && state.detail.id === id){ state.detail.data = r.data; render(); } })
      .catch(e => { if (state.detail && state.detail.id === id){ state.detail.err = e.message || 'Could not load booking'; render(); } });
  }

  function renderList(){
    const list = main.querySelector('#tb-list'); if (!list) return;
    const rows = sortRows(state.rows.filter(matches), state.sort, SORT_KEYS);
    const cnt = main.querySelector('#tb-count'); if (cnt) cnt.textContent = '(' + rows.length + ' of ' + state.rows.length + (state.rows.length === 1 ? ' booking' : ' bookings') + ')';
    const { slice, html } = paginate(rows, state);
    list.innerHTML = rows.length ? slice.map(rowHtml).join('') : '<tr><td colspan="6"><div class="tt-empty">No bookings match these filters.</div></td></tr>';
    const foot = main.querySelector('#tb-foot'); if (foot){ foot.innerHTML = html; wirePagination(foot, pagerCbs); }
    wireRows();
  }

  // ---------- render ----------
  function render(){
    const canExport = !!(state.rows && state.rows.length);
    let h = '<div class="tt-head"><div><h1 class="tt-h1">Travel bookings</h1>' +
      '<div class="tt-lede">Package bookings — customer, hotels, money and (optionally) a fleet car. Net is after cost-except-car, the car cost and commission.</div></div>' +
      '<div class="tt-actions">' +
        '<button class="tt-btn ghost" id="tb-export"' + (canExport ? '' : ' disabled') + '>' + svg(I.download) + 'Export</button>' +
        '<button class="tt-btn prim" id="tb-add">' + svg(I.plus) + 'New booking</button></div></div>';
    if (state.form) h += bookingForm(state.form);
    else if (state.detail) h += detailDrawer(state.detail);
    if (state.err) h += '<div class="tt-card"><div class="tt-empty" style="color:var(--tt-bad)">' + esc(state.err) + '</div></div>';
    else if (!state.rows) h += '<div class="tt-card"><div class="tt-empty">Loading…</div></div>';
    else if (!state.rows.length) h += '<div class="tt-card"><div class="tt-empty">No travel bookings yet — create your first above.</div></div>';
    else h += filterBar() + '<div class="tt-card tt-card-flush"><div class="tt-scrollx"><table class="tt-t">' +
      '<thead><tr><th>Booking</th><th>Dates</th><th>Pax</th><th>Amount</th><th>Status</th><th></th></tr></thead>' +
      '<tbody id="tb-list"></tbody></table></div></div><div class="tt-foot" id="tb-foot"></div>';
    main.innerHTML = h;
    wireChrome();
    if (state.rows && state.rows.length && !state.err) renderList();
  }

  // ---------- form state sync ----------
  function readInto(attr, target){ main.querySelectorAll('[data-' + attr + ']').forEach(i => { target[i.getAttribute('data-' + attr)] = i.value; }); }
  function syncHotels(){ (state.form.hotels || []).forEach(h => ['hotel_name','location','contact'].forEach(fld => { const el = main.querySelector('[data-hf="' + h._id + ':' + fld + '"]'); if (el) h[fld] = el.value; })); }
  function syncForm(){ if (!state.form) return; readInto('f', state.form); if (!state.form.car) state.form.car = {}; readInto('cf', state.form.car); syncHotels(); }
  function updatePreview(){
    const f = Object.assign({}, state.form); readInto('f', f); f.car = Object.assign({}, state.form.car); readInto('cf', f.car);
    const carCost = carCostOf(f);
    const ff = main.querySelector('[data-cf="flat_fare"]'); if (ff) ff.value = carCost;  // keep locked fare = car cost
    const fig = figures(grossOf(f), num(f.cost_except_car)||0, carCost, num(f.commission)||0, f.carType === 'own' ? travelCar(f.car, carCost) : null);
    const mv = (v) => v == null ? 'Pending' : money(v);
    const set = (id, v) => { const el = main.querySelector('#' + id); if (el) el.textContent = v; };
    set('tb-gross', money(fig.gross)); set('tb-tgross', money(fig.travelGross)); set('tb-tnet', mv(fig.travelNet));
    set('tb-cgross', mv(fig.carGross)); set('tb-cnet', mv(fig.carNet));
  }

  // ---------- wiring ----------
  // keep an end date from falling before its start (both the trip and the car sub-form).
  // The range is published as a per-field _bound provider that wirePickers applies to the
  // native min/max ONLY while the picker is open — never while idle/typing, because a live
  // min/max makes Chromium/Edge wipe the day+month the instant a keyboard user starts the
  // year. A start pushed past the end still drags the end along, and doSave re-checks.
  // attr is 'f' (trip) or 'cf' (car).
  function wireDatePair(attr){
    const sd = main.querySelector('.tt-fm [data-' + attr + '="start_date"]');
    const ed = main.querySelector('.tt-fm [data-' + attr + '="end_date"]');
    if (!sd || !ed) return;
    sd._bound = () => ({ max: ed.value || '' });
    ed._bound = () => ({ min: sd.value || '' });
    sd.addEventListener('change', () => { if (sd.value && ed.value && ed.value < sd.value) ed.value = sd.value; updatePreview(); });
    ed.addEventListener('change', updatePreview);
  }
  // a travel booking's fleet car must run inside the trip window: bound the car pickers to
  // [trip start, trip end] (and keep car start <= car end), clamping the car dates if the trip
  // moves/narrows. Bounds publish through _bound (picker-only, see wireDatePair); the clamp
  // still runs on change, and doSave re-checks.
  function wireCarDates(){
    const ts = main.querySelector('.tt-fm [data-f="start_date"]');
    const te = main.querySelector('.tt-fm [data-f="end_date"]');
    const cs = main.querySelector('.tt-fm [data-cf="start_date"]');
    const ce = main.querySelector('.tt-fm [data-cf="end_date"]');
    if (!cs || !ce) return;                                      // car sub-form not shown
    const lo = (a, b) => (!a ? b : !b ? a : (a < b ? a : b));    // min of two date strings (blanks ignored)
    const hi = (a, b) => (!a ? b : !b ? a : (a > b ? a : b));    // max of two date strings
    const clamp = (el, min, max) => { if (!el.value) return; if (min && el.value < min) el.value = min; if (max && el.value > max) el.value = max; };
    const reclamp = () => {
      const tS = ts ? ts.value : '', tE = te ? te.value : '';
      clamp(cs, tS, tE); clamp(ce, tS, tE);                      // pull car dates back inside a moved/narrowed trip
      if (cs.value && ce.value && ce.value < cs.value) ce.value = cs.value;
    };
    cs._bound = () => { const tS = ts ? ts.value : '', tE = te ? te.value : ''; return { min: tS || '', max: lo(tE, ce.value) || '' }; };  // start >= trip start, <= trip end and <= car end
    ce._bound = () => { const tS = ts ? ts.value : '', tE = te ? te.value : ''; return { min: hi(tS, cs.value) || '', max: tE || '' }; };  // end   <= trip end,  >= trip start and >= car start
    reclamp();
    [ts, te, cs, ce].forEach(el => el && el.addEventListener('change', () => { reclamp(); updatePreview(); }));
  }
  // clicking anywhere on a date field opens the picker. Bounds (if any) are set just-in-time
  // for the picker and stripped again the moment the field is typed into or left, so keyboard
  // entry is never constrained (see wireDatePair).
  function wirePickers(){
    main.querySelectorAll('.tt-fm input[type="date"]:not(:disabled)').forEach(el => {
      const clear = () => { el.removeAttribute('min'); el.removeAttribute('max'); };
      el.addEventListener('keydown', clear);
      el.addEventListener('blur', clear);
      el.addEventListener('click', () => {
        const b = el._bound ? el._bound() : {};
        ['min', 'max'].forEach(k => { if (b[k]) el.setAttribute(k, b[k]); else el.removeAttribute(k); });
        try { el.showPicker && el.showPicker(); } catch (_) {}
      });
    });
  }
  // filter From/To is a range too: bound the pickers so it can't be reversed. It's only a
  // filter (a reversed range just matches nothing), so this nudges — it never blocks.
  function wireFilterRange(){
    const from = main.querySelector('[data-flt="from"]'), to = main.querySelector('[data-flt="to"]');
    if (!from || !to) return;
    const sync = () => { to.min = from.value || ''; from.max = to.value || ''; };
    sync();
    from.addEventListener('change', sync);
    to.addEventListener('change', sync);
  }
  function wireChrome(){
    const q = (s) => main.querySelector(s);
    const add = q('#tb-add'); if (add) add.addEventListener('click', () => { state.form = { hotels: [], carType: 'none', car: { pricing_type:'flat' } }; state.cancelId = null; render(); });
    const expBtn = q('#tb-export'); if (expBtn && state.rows && state.rows.length) expBtn.addEventListener('click', () => {
      const view = sortRows(state.rows.filter(matches), state.sort, SORT_KEYS);
      promptBookingExport('travel', { all: state.rows, view, carb: state.carb, cars: state.cars, drivers: state.drivers, payments: state.payments });
    });
    const cancel = q('#tb-cancel'); if (cancel) cancel.addEventListener('click', () => {
      const rd = state.form && state.form._returnDetail;   // opened from the detail drawer → morph back to it
      state.form = null;
      if (rd) { rd.mode = 'detail'; state.detail = rd; }
      render();
    });
    const save = q('#tb-save'); if (save) save.addEventListener('click', doSave);
    const addH = q('#tb-addhotel'); if (addH) addH.addEventListener('click', () => { syncForm(); state.form.hotels.push({ _id: ++hid, hotel_name:'', location:'', contact:'' }); render(); });
    main.querySelectorAll('[data-hdel]').forEach(b => b.addEventListener('click', () => { syncForm(); const id = b.getAttribute('data-hdel'); state.form.hotels = state.form.hotels.filter(h => String(h._id) !== id); render(); }));
    main.querySelectorAll('input[name="tb-cartype"]').forEach(r => r.addEventListener('change', () => {
      syncForm();
      state.form.carType = r.value;
      if (r.value === 'none') state.form.car_cost = '';   // drop the car cost field when no car
      render();
    }));
    const pt = q('[data-cf="pricing_type"]'); if (pt) pt.addEventListener('change', () => { syncForm(); state.form.car.pricing_type = pt.value; render(); });
    main.querySelectorAll('.tt-fm [data-f], .tt-fm [data-cf]').forEach(i => i.addEventListener('input', updatePreview));
    wireDatePair('f'); wireCarDates(); wirePickers(); wirePhoneInputs(main);
    wireCustomerLookup(main, { phoneSel: '.tt-fm [data-f="customer_phone"]', nameSel: '.tt-fm [data-f="customer_name"]', hintSel: '#tb-custhint' });
    // filters
    main.querySelectorAll('[data-flt]').forEach(el => {
      const ev = (el.tagName === 'SELECT' || el.type === 'date') ? 'change' : 'input';
      el.addEventListener(ev, () => { state.filters[el.getAttribute('data-flt')] = el.value; const clr = q('#tb-clear'); if (clr) clr.disabled = !Object.values(state.filters).some(Boolean); listReset(); });
    });
    wireFilterRange();
    wireSort(main, state.sort, listReset);
    const clr = q('#tb-clear'); if (clr) clr.addEventListener('click', () => { state.filters = emptyFilters(); state.page = 1; render(); });
    const exp = q('#tb-expand'); if (exp) exp.addEventListener('click', () => { state.expanded = !state.expanded; render(); });
    // detail drawer actions
    if (state.detail){
      const d = state.detail;
      const dw = q('#tbd-wa'); if (dw) dw.addEventListener('click', () => { const b = d.data || state.rows.find(x => String(x.id) === String(d.id)); if (b) waOpen(b); });
      const de = q('#tbd-edit'); if (de) de.addEventListener('click', () => openEdit(d.id, { prefetched: d.data, returnDetail: d }));
      const dc = q('#tbd-cancel'); if (dc) dc.addEventListener('click', () => { d.mode = 'cancel'; render(); });
      const dr = q('#tbd-restore'); if (dr) dr.addEventListener('click', () => doRestore(d.id, dr));
      const dk = q('#tbdx-keep'); if (dk) dk.addEventListener('click', () => { d.mode = 'detail'; render(); });
      const dok = q('#tbdx-ok'); if (dok) dok.addEventListener('click', () => doCancel(d.id, dok));
    }
    syncFormModal(main, { onClose: () => { state.form = null; state.detail = null; render(); } });
  }
  function wireRows(){
    // click a row (anywhere but its inline buttons/controls) → open the detail drawer
    main.querySelectorAll('#tb-list tr[data-rowopen]').forEach(tr => tr.addEventListener('click', (e) => {
      if (e.target.closest('button, a, input, select, label')) return;   // let the inline action buttons keep working
      openDetail(Number(tr.getAttribute('data-rowopen')));
    }));
    main.querySelectorAll('#tb-list [data-wa]').forEach(el => el.addEventListener('click', () => { const b = state.rows.find(x => String(x.id) === el.getAttribute('data-wa')); if (b) waOpen(b); }));
    main.querySelectorAll('#tb-list [data-pdf]').forEach(b => b.addEventListener('click', () => promptBookingPdf('travel', Number(b.getAttribute('data-pdf')), { cars: state.cars, drivers: state.drivers, direct: true })));
    main.querySelectorAll('#tb-list [data-edit]').forEach(b => b.addEventListener('click', () => openEdit(Number(b.getAttribute('data-edit')))));
    main.querySelectorAll('#tb-list [data-cancel]').forEach(b => b.addEventListener('click', () => { state.cancelId = Number(b.getAttribute('data-cancel')); renderList(); }));
    main.querySelectorAll('#tb-list [data-cxcancel]').forEach(b => b.addEventListener('click', () => { state.cancelId = null; renderList(); }));
    main.querySelectorAll('#tb-list [data-cxok]').forEach(b => b.addEventListener('click', () => doCancel(Number(b.getAttribute('data-cxok')), b)));
    main.querySelectorAll('#tb-list [data-restore]').forEach(b => b.addEventListener('click', () => doRestore(Number(b.getAttribute('data-restore')), b)));
  }

  // ---------- open edit (fetch full booking: hotels + linked car) ----------
  function openEdit(id, opts){
    opts = opts || {};
    const build = (b) => {
      const c = b.car_booking;
      // fleet car → "own"; else a vendor car if there's a car cost or any external detail; else none
      const carType = c ? 'own'
        : ((num(b.car_cost) || b.ext_driver || b.ext_car_no || b.ext_contact) ? 'external' : 'none');
      state.form = {
        id: b.id, display_id: b.display_id, customer_id: b.customer_id ?? null,
        customer_name: b.customer_name || '', customer_phone: b.customer_phone || '',
        start_date: b.start_date || '', end_date: b.end_date || '', pax: b.pax ?? '',
        itinerary: b.itinerary || '', addons: b.addons || '', exclusions: b.exclusions || '',
        booking_amount: b.booking_amount ?? '', cost_except_car: b.cost_except_car ?? '', car_cost: b.car_cost ?? '', commission: b.commission ?? '',
        vendor_name: b.vendor_name || '', vendor_contact: b.vendor_contact || '', comments: b.comments || '',
        ext_driver: b.ext_driver || '', ext_car_no: b.ext_car_no || '', ext_contact: b.ext_contact || '',
        hotels: (b.hotels || []).map(h => ({ _id: ++hid, hotel_name: h.hotel_name || '', location: h.location || '', contact: h.contact || '' })),
        carType, linkedCarId: c ? c.id : null, car: c ? Object.assign({}, c) : { pricing_type:'flat' },
      };
      if (opts.returnDetail) state.form._returnDetail = opts.returnDetail;   // Cancel morphs back to the detail drawer
      state.cancelId = null; state.detail = null; render();
    };
    // opened from the detail drawer → reuse the already-fetched booking (no second round-trip)
    if (opts.prefetched) { build(opts.prefetched); return; }
    const list = main.querySelector('#tb-list'); if (list) list.style.opacity = '.5';
    get('travel-bookings/' + id).then(r => build(r.data)).catch(e => { state.err = e.message || 'Could not open booking'; render(); });
  }

  // travel-linked car is always flat with fare = the booking's car_cost
  function carPayload(c, carCost){
    return {
      car_id: num(c.car_id), driver_id: num(c.driver_id),
      start_date: c.start_date || null, end_date: c.end_date || null,
      duty_type: c.duty_type || null, route: (c.route || '').trim() || null,
      pricing_type: 'flat', flat_fare: carCost, base_fare: null, per_km_rate: null, distance_km: null,
      toll: num(c.toll) || 0, driver_cost: num(c.driver_cost) || 0,
    };
  }
  function doSave(){
    syncForm();
    const f = state.form, err = main.querySelector('#tb-ferr'); err.textContent = '';
    if (!(f.customer_name || '').trim()) { err.textContent = 'Customer name is required.'; return; }
    if (num(f.booking_amount) == null) { err.textContent = 'Enter the booking amount.'; return; }
    if (f.start_date && f.end_date && f.end_date < f.start_date) { err.textContent = 'End date can’t be before the start date.'; return; }
    const phone = (f.customer_phone || '').trim();
    if (phone && !DIGITS10.test(phone)) { err.textContent = 'Customer phone must be a 10-digit number.'; return; }
    const vphone = (f.vendor_contact || '').trim();
    if (vphone && !DIGITS10.test(vphone)) { err.textContent = 'Vendor contact must be a 10-digit number.'; return; }
    for (const h of (f.hotels || [])) { const c = (h.contact || '').trim(); if (c && !DIGITS10.test(c)) { err.textContent = 'Hotel contact must be a 10-digit number.'; return; } }
    // money/count fields must be whole, non-negative numbers (DB INTEGER)
    const moneyFields = [['booking_amount','booking amount'], ['cost_except_car','cost except car'], ['car_cost','car cost'], ['commission','commission'], ['pax','pax'], ['advance','advance']];
    for (const [k, label] of moneyFields) { if (notWhole(f[k])) { err.textContent = 'Enter a whole number for ' + label + ' — no decimals or minus.'; return; } }
    const carType = f.carType || 'none';
    const carCost = carType === 'none' ? 0 : (num(f.car_cost) || 0);
    if (carType === 'own'){
      if (!num(f.car && f.car.car_id)) { err.textContent = 'Pick the fleet car for “Our own car”.'; return; }
      if (!num(f.car_cost)) { err.textContent = 'Enter the car cost — it sets the car’s flat fare.'; return; }
      const c = f.car || {};
      if (c.start_date && c.end_date && c.end_date < c.start_date) { err.textContent = 'Car end date can’t be before the car start date.'; return; }
      // the fleet car must run inside the trip window
      if (f.start_date && f.end_date) {
        const outside = (d) => d && (d < f.start_date || d > f.end_date);
        if (outside(c.start_date) || outside(c.end_date)) { err.textContent = 'Car dates must fall within the trip dates (' + f.start_date + ' to ' + f.end_date + ').'; return; }
      }
      for (const [k, label] of [['toll','toll'], ['driver_cost','driver cost']]) { if (notWhole(c[k])) { err.textContent = 'Enter a whole number for car ' + label + ' — no decimals or minus.'; return; } }
    }
    if (carType === 'external'){
      const ec = (f.ext_contact || '').trim();
      if (ec && !DIGITS10.test(ec)) { err.textContent = 'Car contact must be a 10-digit number.'; return; }
    }
    const customer = { name: f.customer_name.trim(), phone: (f.customer_phone || '').trim() || null };
    const travel = {
      start_date: f.start_date || null, end_date: f.end_date || null, pax: num(f.pax),
      itinerary: (f.itinerary || '').trim() || null, addons: (f.addons || '').trim() || null, exclusions: (f.exclusions || '').trim() || null,
      booking_amount: num(f.booking_amount), cost_except_car: num(f.cost_except_car) || 0, car_cost: carCost, commission: num(f.commission) || 0,
      vendor_name: (f.vendor_name || '').trim() || null, vendor_contact: (f.vendor_contact || '').trim() || null,
      comments: (f.comments || '').trim() || null, car_included: carType === 'own' ? 1 : 0,
      ext_driver: carType === 'external' ? ((f.ext_driver || '').trim() || null) : null,
      ext_car_no: carType === 'external' ? ((f.ext_car_no || '').trim().toUpperCase() || null) : null,
      ext_contact: carType === 'external' ? ((f.ext_contact || '').trim() || null) : null,
    };
    const hotels = (f.hotels || []).filter(h => (h.hotel_name || h.location || h.contact)).map(h => ({ hotel_name: (h.hotel_name||'').trim() || null, location: (h.location||'').trim() || null, contact: (h.contact||'').trim() || null }));
    const btn = main.querySelector('#tb-save'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    // booking is already saved — close the booking modal first, then offer a customer PDF in
    // the SAME modal shell (no stacking); the list reloads when that prompt closes.
    const afterSave = (bid) => {
      state.form = null; render();
      promptBookingPdf('travel', bid, { cars: state.cars, drivers: state.drivers, onClose: load });
    };
    const fail = (e) => { err.textContent = (e && e.data && (e.data.detail || e.data.error)) || e.message || 'Could not save';
      if (btn) { btn.disabled = false; btn.textContent = f.id ? 'Save' : 'Create booking'; } };
    // nested car travels in the body; the worker reconciles the linked fleet car row
    // (update / create / delete) from car_included — so any car-type switch is handled.
    if (f.id){
      const payload = Object.assign({}, travel, { hotels, customer, customer_id: f.customer_id ?? null });
      if (carType === 'own') payload.car = carPayload(f.car, carCost);
      patch('travel-bookings/' + f.id, payload).then(() => afterSave(f.id)).catch(fail);
    } else {
      const body = Object.assign({}, travel, { hotels, customer, customer_id: f.customer_id ?? null });
      if (carType === 'own') body.car = carPayload(f.car, carCost);
      const adv = num(f.advance);
      post('travel-bookings', body)
        .then(res => { const nid = res.data.id;
          return (adv && adv > 0)
            ? post('payments', { travel_booking_id: nid, amount: adv, received_on: f.advance_date || today(), note: 'Advance' }).then(() => nid)
            : nid; })
        .then(nid => afterSave(nid)).catch(fail);
    }
  }

  // ---------- cancel / restore (cascades to linked car booking) ----------
  function doCancel(id, btn){
    const reason = ((main.querySelector('#tbx-reason') || {}).value || '').trim();
    const err = main.querySelector('#tbx-err'); if (err) err.textContent = '';
    if (!reason) { if (err) err.textContent = 'Please enter cancellation reason'; return; }
    if (btn) { btn.disabled = true; btn.textContent = 'Cancelling…'; }
    const car = linkedCar(id);
    patch('travel-bookings/' + id, { cancelled: 1, cancelled_at: nowTs(), cancel_reason: reason })
      .then(() => car ? patch('car-bookings/' + car.id, { cancelled: 1, cancelled_at: nowTs(), cancel_reason: 'Travel booking cancelled' }) : null)
      .then(() => { state.cancelId = null; state.detail = null; load(); })
      .catch(e => { if (err) err.textContent = (e && e.data && (e.data.detail || e.data.error)) || e.message || 'Could not cancel';
        if (btn) { btn.disabled = false; btn.textContent = 'Cancel booking'; } });
  }
  function doRestore(id, btn){
    if (btn) { btn.disabled = true; btn.textContent = 'Restoring…'; }
    const car = linkedCar(id);
    patch('travel-bookings/' + id, { cancelled: 0, cancelled_at: null, cancel_reason: null })
      .then(() => car ? patch('car-bookings/' + car.id, { cancelled: 0, cancelled_at: null, cancel_reason: null }) : null)
      .then(() => { state.detail = null; load(); }).catch(() => { state.detail = null; load(); });
  }

  load();
}
