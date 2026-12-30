// Car bookings screen — standalone car hires plus the read-mostly rows created
// by a travel booking (origin='travel', sharing the parent T#). Pricing is flat
// or distance; distance amount is PENDING until distance_km is entered at trip
// end. Amount/net are computed on the frontend (same logic as dashlib.js).
// Travel-origin rows take NO payments and only expose trip-end fields for edit.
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
const SORT_KEYS = { date: c => [c.start_date || c.end_date || '', c.end_date || c.start_date || ''], amount: c => carAmount(c) };

const esc = (s) => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const money = (n) => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const DUTY = ['Local','Dooars','Hills','Airport','NJP','Others'];
const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
// WhatsApp reach-out for a standalone car booking (travel-origin rows have no own passenger).
function waOpen(c){
  launchWhatsApp({
    phone: c.customer_phone,
    text: bookingTemplate(c, 'car'),
    audit: { entity: 'car_booking', entity_id: c.id, entity_label: c.display_id || null, to: c.customer_name || '' }
  });
}
// WhatsApp icon button — shown on every standalone row; DISABLED (greyed) when the passenger
// has no phone yet, so the affordance is always visible (a nudge to add a passenger).
const waIconBtn = (id, ok) => '<button class="tt-abtn soft tt-wa-btn" data-wa="' + id + '"' + (ok ? '' : ' disabled') +
  ' title="' + (ok ? 'Message on WhatsApp' : 'No phone number — add a passenger to message on WhatsApp') + '" aria-label="Message on WhatsApp">' + svg(I.whatsapp, 'tt-wa-ic') + '</button> ';
// money/count columns are INTEGER rupees/units (no floats, no negatives). notWhole flags a
// provided value that isn't a non-negative integer so doSave can reject it (empty is fine here).
const notWhole = (v) => { const n = num(v); return n != null && (!Number.isInteger(n) || n < 0); };
// vendor contact = 10 digits (DB TEXT, UI rule). [data-phone] inputs strip non-digits live.
const DIGITS10 = /^\d{10}$/;
function wirePhoneInputs(main){
  main.querySelectorAll('[data-phone]').forEach(el => el.addEventListener('input', () => {
    const d = el.value.replace(/\D/g, '').slice(0, 15);
    if (el.value !== d) el.value = d;
  }));
}

// amount (null = pending), net (null when amount pending) — mirrors dashlib.js
function carAmount(c){
  if (c.pricing_type === 'distance') return c.distance_km == null || c.distance_km === '' ? null : (num(c.base_fare)||0) + num(c.distance_km)*(num(c.per_km_rate)||0);
  return num(c.flat_fare) || 0;
}
function carNet(c){ const a = carAmount(c); return a == null ? null : a - (num(c.commission)||0) - (num(c.toll)||0) - (num(c.driver_cost)||0); }

const fmtRange = (a, b) => [a, b].filter(Boolean).map(s => formatHouse(s) || s).join(' → ') || 'Dates TBD';
const nowTs = () => new Date().toISOString().slice(0, 19).replace('T', ' ');  // matches DB datetime('now')
const today = () => new Date().toISOString().slice(0, 10);

const emptyFilters = () => ({ q:'', car:'', driver:'', duty:'', origin:'', pricing:'', status:'', from:'', to:'' });

export function renderCarBookings(main){
  const state = { rows: null, cars: [], drivers: [], err: null, form: null, detail: null, cancelId: null, filters: emptyFilters(), sort: DEFAULT_SORT(), expanded: false, page: 1, pageSize: 10 };
  const listReset = () => { state.page = 1; renderList(); };   // filters/sort/search changed → back to page 1
  const pagerCbs = { onPage: (n) => { state.page = n; renderList(); }, onPageSize: (n) => { state.pageSize = n; state.page = 1; renderList(); } };

  function load(){
    state.rows = null; state.err = null; render();
    Promise.all([get('car-bookings'), get('cars'), get('drivers')])
      .then(([b, c, d]) => { state.rows = b.data; state.cars = c.data; state.drivers = d.data; render(); })
      .catch(e => { state.err = e.message || 'Could not load'; render(); });
  }

  const carLabel = (c) => [c.make, c.model].filter(Boolean).join(' ') + (c.registration_no ? ' · ' + c.registration_no : '');

  // ---------- form ----------
  // option lists: active records, plus the current selection even if inactive
  function carOptions(sel, row){
    const list = state.cars.filter(c => c.active || String(c.id) === String(sel));
    if (sel && !list.some(c => String(c.id) === String(sel)) && row)
      list.unshift({ id: sel, make: row.make, model: row.model, registration_no: row.registration_no });
    return '<option value="">Select car…</option>' +
      list.map(c => '<option value="' + c.id + '"' + (String(c.id) === String(sel) ? ' selected' : '') + '>' + esc(carLabel(c)) + '</option>').join('');
  }
  function driverOptions(sel, row){
    const list = state.drivers.filter(d => d.active || String(d.id) === String(sel));
    if (sel && !list.some(d => String(d.id) === String(sel)) && row && row.driver_name)
      list.unshift({ id: sel, name: row.driver_name });
    return '<option value="">No driver</option>' +
      list.map(d => '<option value="' + d.id + '"' + (String(d.id) === String(sel) ? ' selected' : '') + '>' + esc(d.name) + '</option>').join('');
  }
  function fin(label, name, val, { type='text', ph='', lock=false, hint='', extra='' } = {}){
    return '<label class="tt-field"><span>' + label + (hint ? ' <span class="tt-hint">' + hint + '</span>' : '') + '</span>' +
      '<input type="' + type + '" data-f="' + name + '" value="' + esc(val == null ? '' : val) + '"' +
      (type === 'number' ? ' min="0" step="1" inputmode="numeric"' : '') + (ph ? ' placeholder="' + esc(ph) + '"' : '') + (extra ? ' ' + extra : '') + (lock ? ' disabled' : '') + '></label>';
  }
  function fsel(label, name, optsHtml, lock=false){
    return '<label class="tt-field"><span>' + label + '</span><select data-f="' + name + '"' + (lock ? ' disabled' : '') + '>' + optsHtml + '</select></label>';
  }
  function dutyOptions(sel){
    return '<option value="">Duty type…</option>' + DUTY.map(x => '<option' + (x === sel ? ' selected' : '') + '>' + x + '</option>').join('');
  }

  function bookingForm(f){
    const travel = f.origin === 'travel';
    const isFlat = (f.pricing_type || 'flat') !== 'distance';
    const pricingBlock = isFlat
      ? fin('Flat fare', 'flat_fare', f.flat_fare, { type:'number', ph:'₹', lock:travel })
      : fin('Base fare', 'base_fare', f.base_fare, { type:'number', ph:'₹', lock:travel }) +
        fin('Per-km rate', 'per_km_rate', f.per_km_rate, { type:'number', ph:'₹/km', lock:travel });
    const tripEnd =
      (isFlat ? '' : fin('Distance', 'distance_km', f.distance_km, { type:'number', ph:'km', hint:'(pending till entered)' })) +
      fin('Toll', 'toll', f.toll, { type:'number', ph:'₹' }) +
      fin('Driver cost', 'driver_cost', f.driver_cost, { type:'number', ph:'₹' });

    const amt = carAmount(f), net = carNet(f);
    const preview = '<div class="tt-cbsum" id="cb-preview">' +
      '<div><span class="tt-cbsum-k">Amount</span><span class="tt-cbsum-v" id="cb-amount">' + (amt == null ? 'Pending' : money(amt)) + '</span></div>' +
      '<div><span class="tt-cbsum-k">Net</span><span class="tt-cbsum-v" id="cb-net">' + (net == null ? 'Pending' : money(net)) + '</span></div></div>';

    const title = (f.id ? (travel ? 'Trip details · ' + esc(f.display_id || '') : 'Edit car booking') : 'New car booking') +
        (travel ? ' <span class="tt-type travel">Travel ' + esc(f.display_id || '') + '</span>' : '');
    const passenger = travel
      ? '<div class="tt-custsec"><div class="tt-fgrid">' + fin('Passenger', 'customer_name', f.customer_name, { lock:true, hint:'(from the travel booking)' }) + '</div></div>'
      : '<div class="tt-custsec"><div class="tt-fgrid">' +
          fin('Passenger phone', 'customer_phone', f.customer_phone, { ph:'10-digit mobile', extra:'inputmode="numeric" data-phone' }) +
          fin('Passenger name', 'customer_name', f.customer_name, { ph:'Name' }) +
        '</div>' +
        '<div class="tt-asub tt-custhint" id="cb-custhint"></div></div>';
    const body =
      (travel ? '<div class="tt-asub" style="margin-bottom:10px;">This booking belongs to a travel booking — core details are set there. You can fill trip-end figures and the driver here. It takes no customer payments.</div>' : '') +
      passenger +
      '<div class="tt-fgrid">' +
        fsel('Car', 'car_id', carOptions(f.car_id, f), travel) +
        fsel('Driver', 'driver_id', driverOptions(f.driver_id, f)) +
        fin('Start date', 'start_date', f.start_date, { type:'date', lock:travel }) +
        fin('End date', 'end_date', f.end_date, { type:'date', lock:travel }) +
        fsel('Duty type', 'duty_type', dutyOptions(f.duty_type), travel) +
        fin('Route', 'route', f.route, { ph:'e.g. NJP → Gangtok', lock:travel }) +
        fin('Vendor', 'vendor_name', f.vendor_name, { ph:'Referral source', lock:travel }) +
        fin('Vendor contact', 'vendor_contact', f.vendor_contact, { lock:travel, ph:'10-digit mobile', extra:'inputmode="numeric" data-phone' }) +
        fin('Commission', 'commission', f.commission, { type:'number', ph:'₹', lock:travel }) +
      '</div>' +
      '<div class="tt-group"><h3>Pricing</h3><span class="rule"></span></div>' +
      '<div class="tt-fgrid">' +
        fsel('Pricing type', 'pricing_type', '<option value="flat"' + (isFlat ? ' selected' : '') + '>Flat</option><option value="distance"' + (!isFlat ? ' selected' : '') + '>Distance</option>', travel) +
        pricingBlock +
      '</div>' +
      '<div class="tt-group"><h3>Trip end <span class="tt-hint">— fill after the trip</span></h3><span class="rule"></span></div>' +
      '<div class="tt-fgrid">' + tripEnd + '</div>' +
      preview +
      (f.id ? '' :
        '<div class="tt-group"><h3>Advance <span class="tt-hint">— optional, saved as a payment</span></h3><span class="rule"></span></div>' +
        '<div class="tt-fgrid">' +
          fin('Advance received', 'advance', f.advance, { type:'number', ph:'₹' }) +
          fin('Advance date', 'advance_date', f.advance_date || today(), { type:'date' }) +
        '</div>') +
      '<div class="tt-fgrid" style="margin-top:12px;">' + fin('Remarks', 'remarks', f.remarks, { ph:'Notes' }) + '</div>';
    const footer =
      '<div class="tt-ferr" id="cb-ferr"></div>' +
      '<button class="tt-btn ghost" id="cb-cancel">Cancel</button>' +
      '<button class="tt-btn prim" id="cb-save">' + (f.id ? 'Save' : 'Create booking') + '</button>';
    return formModal({ title, body, footer, wide: true });
  }

  function cancelPanel(c){
    return '<div class="tt-delpanel">' +
      '<div class="tt-delpanel-hd">Cancel booking ' + esc(c.display_id) + '?</div>' +
      '<div class="tt-asub">It stays on record but drops out of revenue, pending and the split pot. You can restore it later.</div>' +
      '<label class="tt-field" style="max-width:360px;"><span>Reason</span><input type="text" id="cx-reason" placeholder="Why it was cancelled"></label>' +
      '<div class="tt-ferr" id="cx-err"></div>' +
      '<div class="tt-factions" style="justify-content:flex-start;"><button class="tt-abtn soft" data-cxcancel="' + c.id + '">Keep booking</button>' +
      '<button class="tt-abtn danger" data-cxok="' + c.id + '">Cancel booking</button></div></div>';
  }

  // ---------- detail drawer (click a row → view-all → morph in place to edit / cancel) ----------
  // One drawer, three modes: 'detail' (all fields + actions), 'cancel' (reason step), and
  // the edit form (state.form, opened from here with a _returnDetail crumb so its Cancel
  // morphs back here). The joined car-bookings row already carries every field, so no fetch.
  const dl = (pairs) => '<div class="tt-dl">' + pairs.filter(Boolean).map(([k, v]) => {
    const blank = (v == null || v === '');
    return '<div class="k">' + esc(k) + '</div><div class="v' + (blank ? ' muted' : '') + '">' + (blank ? '—' : esc(v)) + '</div>';
  }).join('') + '</div>';
  function detailBody(c){
    const travel = c.origin === 'travel';
    const cancelled = !!c.cancelled;
    const amt = carAmount(c), net = carNet(c);
    const top = '<div class="tt-dtop">' +
      '<span class="tt-type ' + (travel ? 'travel' : 'car') + '">' + (travel ? 'Travel ' + esc(c.display_id) : esc(c.display_id)) + '</span>' +
      (cancelled ? ' <span class="tt-badge done">Cancelled</span>' : '') +
      (cancelled && c.cancel_reason ? ' <span class="tt-cellsub" style="max-width:none;">Reason: ' + esc(c.cancel_reason) + '</span>' : '') + '</div>';
    const booking = dl([
      ['Passenger', c.customer_name], ['Phone', c.customer_phone],
      ['Car', [c.make, c.model].filter(Boolean).join(' ') + (c.registration_no ? ' · ' + c.registration_no : '')],
      ['Type', travel ? 'Travel-linked (' + c.display_id + ')' : 'Standalone'],
      ['Driver', c.driver_name], ['Dates', fmtRange(c.start_date, c.end_date)],
      ['Duty', c.duty_type], ['Route', c.route],
      ['Vendor', c.vendor_name], ['Vendor contact', c.vendor_contact],
      ['Commission', money(num(c.commission) || 0)],
    ]);
    const flat = (c.pricing_type || 'flat') !== 'distance';
    const pricing = flat
      ? dl([['Pricing', 'Flat'], ['Flat fare', c.flat_fare != null ? money(c.flat_fare) : null]])
      : dl([['Pricing', 'Distance'], ['Base fare', money(num(c.base_fare) || 0)],
            ['Per-km rate', c.per_km_rate != null ? money(c.per_km_rate) + '/km' : null],
            ['Distance', (c.distance_km == null || c.distance_km === '') ? 'Pending' : (c.distance_km + ' km')]]);
    const tripEnd = dl([['Toll', money(num(c.toll) || 0)], ['Driver cost', money(num(c.driver_cost) || 0)], ['Remarks', c.remarks]]);
    const item = (k, v, cls) => '<div><span class="tt-cbsum-k">' + k + '</span><span class="tt-cbsum-v' + (cls ? ' ' + cls : '') + '">' + v + '</span></div>';
    const strip = '<div class="tt-cbsum">' +
      item('Amount', amt == null ? 'Pending' : money(amt)) +
      item('Net', net == null ? 'Pending' : money(net), 'pot') + '</div>';
    return top +
      '<div class="tt-group"><h3>Booking</h3><span class="rule"></span></div>' + booking +
      '<div class="tt-group"><h3>Pricing</h3><span class="rule"></span></div>' + pricing +
      '<div class="tt-group"><h3>Trip end</h3><span class="rule"></span></div>' + tripEnd +
      strip;
  }
  function detailFooter(c){
    const travel = c.origin === 'travel';
    const cancelled = !!c.cancelled;
    return '<div class="tt-ferr" id="cbd-err"></div>' +
      (!travel ? '<button type="button" class="tt-btn ghost" id="cbd-wa"' + (canWhatsApp(c.customer_phone) ? '' : ' disabled title="No phone number — add a passenger to message on WhatsApp"') + '>' + svg(I.whatsapp, 'tt-wa-ic') + ' WhatsApp</button>' : '') +
      (!travel ? (cancelled
        ? '<button class="tt-btn ghost" id="cbd-restore">Restore booking</button>'
        : '<button class="tt-btn ghost" id="cbd-cancel" style="color:var(--tt-bad);">Cancel booking</button>') : '') +
      '<button class="tt-btn prim" id="cbd-edit">' + (travel ? 'Trip details' : 'Edit') + '</button>';
  }
  function cancelStepBody(c){
    return '<div class="tt-asub" style="font-size:14px;color:var(--tt-ink);font-weight:650;margin-bottom:4px;">Cancel booking ' + esc(c.display_id || '') + '?</div>' +
      '<div class="tt-asub">It stays on record but drops out of revenue, pending and the split pot. You can restore it later.</div>' +
      '<label class="tt-field" style="margin-top:12px;"><span>Reason</span><input type="text" id="cx-reason" placeholder="Why it was cancelled"></label>' +
      '<div class="tt-ferr" id="cx-err"></div>';
  }
  function cancelStepFooter(){
    return '<button class="tt-btn ghost" id="cbdx-keep">Keep booking</button>' +
      '<button class="tt-btn prim" id="cbdx-ok" style="background:var(--tt-bad);">Cancel booking</button>';
  }
  function detailDrawer(d){
    const c = state.rows && state.rows.find(x => String(x.id) === String(d.id));
    if (!c) return formModal({ title: 'Booking', body: '<div class="tt-empty">This booking is no longer here.</div>', footer: '', wide: true });
    if (d.mode === 'cancel') return formModal({ title: 'Cancel booking' + (c.display_id ? ' · ' + esc(c.display_id) : ''), body: cancelStepBody(c), footer: cancelStepFooter(), wide: true });
    const title = esc(c.customer_name || [c.make, c.model].filter(Boolean).join(' ') || 'Car booking') + (c.display_id ? ' · ' + esc(c.display_id) : '');
    return formModal({ title, body: detailBody(c), footer: detailFooter(c), wide: true });
  }
  function openDetail(id){ state.form = null; state.cancelId = null; state.detail = { id, mode: 'detail' }; render(); }
  function openEditFromDetail(id){
    const c = state.rows.find(x => String(x.id) === String(id));
    if (!c) return;
    state.form = Object.assign({}, c, { _returnDetail: { id, mode: 'detail' } });  // Cancel morphs back to detail
    state.cancelId = null; state.detail = null; render();
  }

  // ---------- render ----------
  function render(){
    const canExport = !!(state.rows && state.rows.length);
    let h = '<div class="tt-head"><div><h1 class="tt-h1">Car bookings</h1>' +
      '<div class="tt-lede">Standalone car hires and the fleet cars used by travel bookings. Distance trips stay pending until the kilometres are entered.</div></div>' +
      '<div class="tt-actions">' +
        '<button class="tt-btn ghost" id="cb-export"' + (canExport ? '' : ' disabled') + '>' + svg(I.download) + 'Export</button>' +
        '<button class="tt-btn prim" id="cb-add">' + svg(I.plus) + 'New booking</button></div></div>';

    if (state.form) h += bookingForm(state.form);
    else if (state.detail) h += detailDrawer(state.detail);

    if (state.err) h += '<div class="tt-card"><div class="tt-empty" style="color:var(--tt-bad)">' + esc(state.err) + '</div></div>';
    else if (!state.rows) h += '<div class="tt-card"><div class="tt-empty">Loading…</div></div>';
    else if (!state.rows.length) h += '<div class="tt-card"><div class="tt-empty">No car bookings yet — create your first above.</div></div>';
    else h += filterBar() + '<div class="tt-card tt-card-flush"><div class="tt-scrollx"><table class="tt-t">' +
      '<thead><tr><th>Passenger</th><th>Driver</th><th>Dates</th><th>Amount</th><th></th></tr></thead>' +
      '<tbody id="cb-list"></tbody></table></div></div><div class="tt-foot" id="cb-foot"></div>';
    main.innerHTML = h;
    wireChrome();
    if (state.rows && state.rows.length && !state.err) renderList();
  }

  // ---------- filters ----------
  const opt = (v, label, sel) => '<option value="' + esc(v) + '"' + (sel === v ? ' selected' : '') + '>' + esc(label) + '</option>';
  function filterBar(){
    const f = state.filters;
    const carMap = {}; state.rows.forEach(c => { if (c.car_id != null && !carMap[c.car_id]) carMap[c.car_id] = [c.make, c.model].filter(Boolean).join(' ') + (c.registration_no ? ' · ' + c.registration_no : ''); });
    const carOpts = '<option value="">All cars</option>' + Object.keys(carMap).map(id => opt(id, carMap[id], f.car)).join('');
    const drvMap = {}; let hasNoDrv = false;
    state.rows.forEach(c => { if (c.driver_id != null) { if (!drvMap[c.driver_id]) drvMap[c.driver_id] = c.driver_name || ('#' + c.driver_id); } else hasNoDrv = true; });
    const drvOpts = '<option value="">All drivers</option>' + (hasNoDrv ? opt('none', 'No driver', f.driver) : '') + Object.keys(drvMap).map(id => opt(id, drvMap[id], f.driver)).join('');
    const dutyOpts = '<option value="">All duties</option>' + DUTY.map(d => opt(d, d, f.duty)).join('');

    const ctrl = {
      from:    '<label class="tt-field"><span>From date</span><input type="date" data-flt="from" value="' + esc(f.from) + '"></label>',
      to:      '<label class="tt-field"><span>To date</span><input type="date" data-flt="to" value="' + esc(f.to) + '"></label>',
      status:  '<label class="tt-field"><span>Status</span><select data-flt="status"><option value="">All status</option>' + opt('active', 'Active', f.status) + opt('cancelled', 'Cancelled', f.status) + opt('pending', 'Amount pending', f.status) + '</select></label>',
      duty:    '<label class="tt-field"><span>Duty</span><select data-flt="duty">' + dutyOpts + '</select></label>',
      q:       '<label class="tt-field tt-fltwide"><span>Search</span><input type="text" data-flt="q" value="' + esc(f.q) + '" placeholder="Passenger, ID, reg, driver…"></label>',
      car:     '<label class="tt-field"><span>Car</span><select data-flt="car">' + carOpts + '</select></label>',
      driver:  '<label class="tt-field"><span>Driver</span><select data-flt="driver">' + drvOpts + '</select></label>',
      pricing: '<label class="tt-field"><span>Pricing</span><select data-flt="pricing"><option value="">All pricing</option>' + opt('flat', 'Flat', f.pricing) + opt('distance', 'Distance', f.pricing) + '</select></label>',
      origin:  '<label class="tt-field"><span>Type</span><select data-flt="origin"><option value="">All types</option>' + opt('standalone', 'Standalone', f.origin) + opt('travel', 'Travel-linked', f.origin) + '</select></label>',
    };
    const hiddenActive = ['car', 'driver', 'pricing', 'origin'].filter(k => f[k]).length;
    const anyActive = Object.values(f).some(Boolean);
    // search is always visible (leftmost, before Sort by); so are date range + status + duty; the rest flow in when expanded
    let items = ctrl.q + sortField(SORT_OPTS, state.sort) + ctrl.from + ctrl.to + ctrl.status + ctrl.duty;
    if (state.expanded) items += ctrl.car + ctrl.driver + ctrl.pricing + ctrl.origin;
    items += '<button class="tt-abtn soft tt-fmorebtn" id="cb-expand">' + (state.expanded ? 'Fewer filters' : 'More filters' + (hiddenActive ? ' (' + hiddenActive + ')' : '')) + '</button>';
    items += '<button class="tt-abtn soft tt-fmorebtn" id="cb-clear"' + (anyActive ? '' : ' disabled') + '>Reset filters</button>';
    return '<div class="tt-cbfilters">' +
      '<div class="tt-fhdr">Filters <span class="tt-asub" id="cb-count"></span></div>' +
      '<div class="tt-fbar">' + items + '</div></div>';
  }
  function matches(c){
    const f = state.filters;
    if (f.q){ const hay = [c.display_id, c.customer_name, c.customer_phone, c.registration_no, c.make, c.model, c.driver_name, c.route, c.vendor_name, c.remarks, c.cancel_reason].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(f.q.toLowerCase())) return false; }
    if (f.car && String(c.car_id) !== f.car) return false;
    if (f.driver){ if (f.driver === 'none'){ if (c.driver_id != null) return false; } else if (String(c.driver_id) !== f.driver) return false; }
    if (f.duty && c.duty_type !== f.duty) return false;
    if (f.origin && c.origin !== f.origin) return false;
    if (f.pricing && (c.pricing_type || 'flat') !== f.pricing) return false;
    if (f.status === 'active' && c.cancelled) return false;
    if (f.status === 'cancelled' && !c.cancelled) return false;
    if (f.status === 'pending' && carAmount(c) != null) return false;
    if (f.from || f.to){
      const s = (c.start_date || c.end_date), e = (c.end_date || c.start_date);
      if (!s && !e) return false;                       // undated can't match a date window
      if (f.from && (e || s) < f.from) return false;    // ends before the window
      if (f.to && (s || e) > f.to) return false;        // starts after the window
    }
    return true;
  }
  function rowHtml(c){
    const travel = c.origin === 'travel';
    const cancelled = !!c.cancelled;
    const amt = carAmount(c), net = carNet(c);
    const trip = [c.duty_type, (c.route && c.route !== c.duty_type ? c.route : '')].filter(Boolean).join(' · ');
    const money2 = amt == null
      ? '<div class="tt-cbamt-v pend">Pending</div>'
      : '<div class="tt-cbamt-v">' + money(amt) + '</div>' +
        (net == null || net === amt ? '' : '<div class="tt-cbamt-net">net ' + money(net) + '</div>');
    let actBtns = (travel ? '' : waIconBtn(c.id, canWhatsApp(c.customer_phone)) + '<button class="tt-abtn soft" data-pdf="' + c.id + '" title="Download booking PDF">PDF</button> ')
      + '<button class="tt-abtn soft" data-edit="' + c.id + '">' + (travel ? 'Trip details' : 'Edit') + '</button>';
    if (!travel) actBtns += cancelled
      ? ' <button class="tt-abtn soft" data-restore="' + c.id + '">Restore</button>'
      : ' <button class="tt-abtn danger" data-cancel="' + c.id + '">Cancel</button>';
    const carLabelStr = [c.make, c.model].filter(Boolean).join(' ') + (c.registration_no ? ' · ' + c.registration_no : '');
    const sub = [carLabelStr, trip, (cancelled && c.cancel_reason ? 'Reason: ' + c.cancel_reason : '')].filter(Boolean).join(' · ');
    const who = c.customer_name ? esc(c.customer_name) : '<span class="tt-sub">' + (travel ? 'Traveller' : 'Add passenger') + '</span>';
    const row = '<tr data-rowopen="' + c.id + '" class="tt-row-click' + (cancelled ? ' tt-row-off' : '') + '">' +
        '<td>' +
          '<div class="tt-who">' + who +
            ' <span class="tt-type ' + (travel ? 'travel' : 'car') + '">' + (travel ? 'Travel ' + esc(c.display_id) : esc(c.display_id)) + '</span>' +
            (cancelled ? ' <span class="tt-badge done">Cancelled</span>' : '') + '</div>' +
          (sub ? '<div class="tt-cellsub" title="' + esc(sub) + '">' + esc(sub) + '</div>' : '') +
        '</td>' +
        '<td>' + (c.driver_name ? esc(c.driver_name) : '<span class="tt-sub">No driver</span>') + '</td>' +
        '<td class="tt-tdates">' + esc(fmtRange(c.start_date, c.end_date)) + '</td>' +
        '<td class="tt-tnum"><div class="tt-cbamt' + (cancelled ? ' off' : '') + '">' + money2 + '</div></td>' +
        '<td class="tt-tact">' + actBtns + '</td>' +
      '</tr>';
    return row + (state.cancelId === c.id ? '<tr class="tt-rowx"><td colspan="5">' + cancelPanel(c) + '</td></tr>' : '');
  }
  function renderList(){
    const list = main.querySelector('#cb-list'); if (!list) return;
    const rows = sortRows(state.rows.filter(matches), state.sort, SORT_KEYS);
    const cnt = main.querySelector('#cb-count'); if (cnt) cnt.textContent = '(' + rows.length + ' of ' + state.rows.length + (state.rows.length === 1 ? ' booking' : ' bookings') + ')';
    const { slice, html } = paginate(rows, state);
    list.innerHTML = rows.length ? slice.map(rowHtml).join('') : '<tr><td colspan="5"><div class="tt-empty">No bookings match these filters.</div></td></tr>';
    const foot = main.querySelector('#cb-foot'); if (foot){ foot.innerHTML = html; wirePagination(foot, pagerCbs); }
    wireRows();
  }

  // ---------- wiring ----------
  function readForm(){
    const o = {};
    main.querySelectorAll('[data-f]').forEach(i => { o[i.getAttribute('data-f')] = i.value; });
    return o;
  }
  function syncForm(){ if (state.form) Object.assign(state.form, readForm()); }
  function updatePreview(){
    const f = Object.assign({}, state.form, readForm());
    const amt = carAmount(f), net = carNet(f);
    const a = main.querySelector('#cb-amount'), n = main.querySelector('#cb-net');
    if (a) a.textContent = amt == null ? 'Pending' : money(amt);
    if (n) n.textContent = net == null ? 'Pending' : money(net);
  }

  // keep an end date from falling before its start. The range is published as a
  // per-field _bound provider that wirePickers applies to the native min/max ONLY
  // while the picker is open — never while idle/typing, because a live min/max makes
  // Chromium/Edge wipe the day+month the instant a keyboard user starts the year.
  // A start pushed past the end still drags the end along, and doSave re-checks.
  function wireDatePair(startName, endName){
    const sd = main.querySelector('.tt-fm [data-f="' + startName + '"]');
    const ed = main.querySelector('.tt-fm [data-f="' + endName + '"]');
    if (!sd || !ed) return;
    sd._bound = () => ({ max: ed.value || '' });
    ed._bound = () => ({ min: sd.value || '' });
    sd.addEventListener('change', () => { if (sd.value && ed.value && ed.value < sd.value) ed.value = sd.value; updatePreview(); });
    ed.addEventListener('change', updatePreview);
  }
  // clicking anywhere on a date field opens the picker (nicer than hunting the tiny glyph).
  // Bounds (if any) are set just-in-time for the picker and stripped again the moment the
  // field is typed into or left, so keyboard entry is never constrained (see wireDatePair).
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

  // chrome = header + form + filter bar (rebuilt only on a full render, so the
  // filter controls keep focus/caret while the list re-renders beneath them)
  function wireChrome(){
    const q = (s) => main.querySelector(s);
    const add = q('#cb-add'); if (add) add.addEventListener('click', () => { state.form = { pricing_type:'flat', origin:'standalone' }; render(); });
    const expBtn = q('#cb-export'); if (expBtn && state.rows && state.rows.length) expBtn.addEventListener('click', () => {
      const view = sortRows(state.rows.filter(matches), state.sort, SORT_KEYS);
      promptBookingExport('car', { all: state.rows, view, cars: state.cars, drivers: state.drivers });
    });
    const cancel = q('#cb-cancel'); if (cancel) cancel.addEventListener('click', () => {
      const rd = state.form && state.form._returnDetail;   // opened from the detail drawer → morph back to it
      state.form = null;
      if (rd) { rd.mode = 'detail'; state.detail = rd; }
      render();
    });
    const save = q('#cb-save'); if (save) save.addEventListener('click', doSave);
    const pt = q('[data-f="pricing_type"]'); if (pt) pt.addEventListener('change', () => { syncForm(); state.form.pricing_type = pt.value; render(); });
    main.querySelectorAll('.tt-fm [data-f]').forEach(i => i.addEventListener('input', updatePreview));
    wireDatePair('start_date', 'end_date');
    wirePickers();
    wirePhoneInputs(main);
    wireCustomerLookup(main, { phoneSel: '.tt-fm [data-f="customer_phone"]', nameSel: '.tt-fm [data-f="customer_name"]', hintSel: '#cb-custhint' });
    // filters: text filters live-update (keeps focus), selects/dates on change
    main.querySelectorAll('[data-flt]').forEach(el => {
      const ev = (el.tagName === 'SELECT' || el.type === 'date') ? 'change' : 'input';
      el.addEventListener(ev, () => {
        state.filters[el.getAttribute('data-flt')] = el.value;
        const clr = q('#cb-clear'); if (clr) clr.disabled = !Object.values(state.filters).some(Boolean);
        listReset();
      });
    });
    wireFilterRange();
    wireSort(main, state.sort, listReset);
    const clr = q('#cb-clear'); if (clr) clr.addEventListener('click', () => { state.filters = emptyFilters(); state.page = 1; render(); });
    const exp = q('#cb-expand'); if (exp) exp.addEventListener('click', () => { state.expanded = !state.expanded; render(); });
    // detail drawer actions
    if (state.detail){
      const d = state.detail;
      const dw = q('#cbd-wa'); if (dw) dw.addEventListener('click', () => { const c = state.rows.find(x => String(x.id) === String(d.id)); if (c) waOpen(c); });
      const de = q('#cbd-edit'); if (de) de.addEventListener('click', () => openEditFromDetail(d.id));
      const dc = q('#cbd-cancel'); if (dc) dc.addEventListener('click', () => { d.mode = 'cancel'; render(); });
      const dr = q('#cbd-restore'); if (dr) dr.addEventListener('click', () => doRestore(d.id, dr));
      const dk = q('#cbdx-keep'); if (dk) dk.addEventListener('click', () => { d.mode = 'detail'; render(); });
      const dok = q('#cbdx-ok'); if (dok) dok.addEventListener('click', () => doCancel(d.id, dok));
    }
    syncFormModal(main, { onClose: () => { state.form = null; state.detail = null; render(); } });
  }
  // row actions — re-wired every time the list re-renders
  function wireRows(){
    // click a row (anywhere but its inline buttons/controls) → open the detail drawer
    main.querySelectorAll('#cb-list tr[data-rowopen]').forEach(tr => tr.addEventListener('click', (e) => {
      if (e.target.closest('button, a, input, select, label')) return;   // let the inline action buttons keep working
      openDetail(Number(tr.getAttribute('data-rowopen')));
    }));
    main.querySelectorAll('#cb-list [data-wa]').forEach(b => b.addEventListener('click', () => { const c = state.rows.find(x => String(x.id) === b.getAttribute('data-wa')); if (c) waOpen(c); }));
    main.querySelectorAll('#cb-list [data-pdf]').forEach(b => b.addEventListener('click', () => promptBookingPdf('car', Number(b.getAttribute('data-pdf')), { cars: state.cars, drivers: state.drivers, direct: true })));
    main.querySelectorAll('#cb-list [data-edit]').forEach(b => b.addEventListener('click', () => {
      const c = state.rows.find(x => String(x.id) === b.getAttribute('data-edit'));
      state.form = Object.assign({}, c); state.cancelId = null; render();
    }));
    main.querySelectorAll('#cb-list [data-cancel]').forEach(b => b.addEventListener('click', () => { state.cancelId = Number(b.getAttribute('data-cancel')); renderList(); }));
    main.querySelectorAll('#cb-list [data-cxcancel]').forEach(b => b.addEventListener('click', () => { state.cancelId = null; renderList(); }));
    main.querySelectorAll('#cb-list [data-cxok]').forEach(b => b.addEventListener('click', () => doCancel(Number(b.getAttribute('data-cxok')), b)));
    main.querySelectorAll('#cb-list [data-restore]').forEach(b => b.addEventListener('click', () => doRestore(Number(b.getAttribute('data-restore')), b)));
  }

  function doCancel(id, btn){
    const reason = ((main.querySelector('#cx-reason') || {}).value || '').trim();
    const err = main.querySelector('#cx-err'); if (err) err.textContent = '';
    if (!reason) { if (err) err.textContent = 'Please enter cancellation reason'; return; }
    if (btn) { btn.disabled = true; btn.textContent = 'Cancelling…'; }
    patch('car-bookings/' + id, { cancelled: 1, cancelled_at: nowTs(), cancel_reason: reason })
      .then(() => { state.cancelId = null; state.detail = null; load(); })
      .catch(e => { if (err) err.textContent = (e && e.data && (e.data.detail || e.data.error)) || e.message || 'Could not cancel';
        if (btn) { btn.disabled = false; btn.textContent = 'Cancel booking'; } });
  }

  function doRestore(id, btn){
    if (btn) { btn.disabled = true; btn.textContent = 'Restoring…'; }
    patch('car-bookings/' + id, { cancelled: 0, cancelled_at: null, cancel_reason: null })
      .then(() => { state.detail = null; load(); }).catch(() => { state.detail = null; load(); });
  }

  function doSave(){
    syncForm();
    const f = state.form, err = main.querySelector('#cb-ferr'); err.textContent = '';
    const travel = f.origin === 'travel';
    if (!travel && !f.car_id) { err.textContent = 'Pick a car.'; return; }
    if (!travel && f.start_date && f.end_date && f.end_date < f.start_date) { err.textContent = 'End date can’t be before the start date.'; return; }
    if (!travel) { const vc = (f.vendor_contact || '').trim(); if (vc && !DIGITS10.test(vc)) { err.textContent = 'Vendor contact must be a 10-digit number.'; return; } }
    if (!travel) { const cp = (f.customer_phone || '').trim(); if (cp && !DIGITS10.test(cp)) { err.textContent = 'Passenger phone must be a 10-digit number.'; return; } }
    const flat = (f.pricing_type || 'flat') !== 'distance';
    if (!travel) {
      if (flat && num(f.flat_fare) == null) { err.textContent = 'Enter the flat fare.'; return; }
      if (!flat && num(f.per_km_rate) == null) { err.textContent = 'Enter the per-km rate.'; return; }
    }
    // every money/count field must be a whole, non-negative number (DB stores INTEGER rupees/km)
    const moneyFields = travel
      ? [['distance_km','distance (km)'], ['toll','toll'], ['driver_cost','driver cost']]
      : [['flat_fare','flat fare'], ['base_fare','base fare'], ['per_km_rate','per-km rate'], ['distance_km','distance (km)'],
         ['toll','toll'], ['driver_cost','driver cost'], ['commission','commission'], ['advance','advance']];
    for (const [k, label] of moneyFields) {
      if (notWhole(f[k])) { err.textContent = 'Enter a whole number for ' + label + ' — no decimals or minus.'; return; }
    }
    // build payload: full for standalone, trip-end only for travel-origin rows
    let payload;
    if (travel) {
      payload = { driver_id: num(f.driver_id), distance_km: num(f.distance_km), toll: num(f.toll), driver_cost: num(f.driver_cost), remarks: (f.remarks || '').trim() || null };
    } else {
      payload = {
        car_id: num(f.car_id), driver_id: num(f.driver_id),
        start_date: f.start_date || null, end_date: f.end_date || null,
        duty_type: f.duty_type || null, route: (f.route || '').trim() || null,
        vendor_name: (f.vendor_name || '').trim() || null, vendor_contact: (f.vendor_contact || '').trim() || null,
        commission: num(f.commission) || 0, pricing_type: flat ? 'flat' : 'distance',
        flat_fare: flat ? num(f.flat_fare) : null,
        base_fare: flat ? null : (num(f.base_fare) || 0), per_km_rate: flat ? null : num(f.per_km_rate),
        distance_km: flat ? null : num(f.distance_km),
        toll: num(f.toll) || 0, driver_cost: num(f.driver_cost) || 0,
        remarks: (f.remarks || '').trim() || null,
        // passenger → the customer registry (phone-keyed upsert in the Worker)
        customer: { name: (f.customer_name || '').trim() || null, phone: (f.customer_phone || '').trim() || null },
        customer_id: f.customer_id != null ? f.customer_id : null,
      };
    }
    const id = f.id, btn = main.querySelector('#cb-save');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    const adv = num(f.advance);
    const finish = () => { state.form = null; load(); };
    // travel-origin rows are internal fleet rows (customer holds the travel booking's PDF) — no prompt.
    // Otherwise close the booking modal first, then offer the PDF in the SAME modal shell (no
    // stacking); the list reloads when that prompt closes.
    const afterSave = (bid) => {
      if (travel) { finish(); return; }
      state.form = null; render();
      promptBookingPdf('car', bid, { cars: state.cars, drivers: state.drivers, onClose: load });
    };
    const fail = (e) => { err.textContent = (e && e.data && (e.data.detail || e.data.error)) || e.message || 'Could not save';
      if (btn) { btn.disabled = false; btn.textContent = id ? 'Save' : 'Create booking'; } };
    if (id) { patch('car-bookings/' + id, payload).then(() => afterSave(id)).catch(fail); return; }
    // new booking: create it, then (optionally) record the advance as a payment
    post('car-bookings', payload)
      .then(res => { const nid = res.data.id;
        return (adv && adv > 0)
          ? post('payments', { car_booking_id: nid, amount: adv, received_on: f.advance_date || today(), note: 'Advance' }).then(() => nid)
          : nid; })
      .then(nid => afterSave(nid)).catch(fail);
  }

  load();
}
