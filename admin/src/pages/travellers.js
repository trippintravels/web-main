// Travellers — a read-only directory over the shared customer registry (the `customers`
// table). Everyone who's been on a travel or standalone car booking shows here with their
// name, phone, how many bookings they're on (travel + standalone car), and when they were
// first added. Standard search + sort on top. Clicking a row opens a right drawer with that
// traveller's full booking history (travel + car), each with dates, amount and status.
// Bookings create/link customers through the booking forms (phone-keyed — a repeat customer
// links by their number). This screen browses them and can also pre-register a traveller
// (name + phone) straight into the registry via an "Add traveller" drawer.
import { get, post } from '@/api/client.js';
import { I, svg } from '@/components/icons.js';
import { sortField, wireSort, sortRows } from '@/components/sortui.js';
import { paginate, wirePagination } from '@/components/pagination.js';
import { formModal, syncFormModal } from '@/components/formmodal.js';
import { promptBookingExport } from '@/export/bookingexport.js';
import { formatHouse } from '@/lib/datefmt.js';
import { launchWhatsApp, canWhatsApp } from '@/components/whatsapp.js';
import { travellerTemplate } from '@/lib/whatsapp.js';

const esc = (s) => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const DIGITS10 = /^\d{10}$/;
const money = (n) => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const fmtRange = (a, b) => [a, b].filter(Boolean).map(s => formatHouse(s) || s).join(' → ') || 'Dates TBD';
// WhatsApp reach-out for a registry traveller.
function waOpen(c){
  launchWhatsApp({
    phone: c.phone,
    text: travellerTemplate(c),
    audit: { entity: 'customer', entity_id: c.id, entity_label: c.name || null, to: c.name || '' }
  });
}
// Always shown; DISABLED (greyed) when the traveller has no phone — identical affordance everywhere.
const waIconBtn = (id, ok) => '<button class="tt-abtn soft tt-wa-btn" data-wa="' + id + '"' + (ok ? '' : ' disabled') +
  ' title="' + (ok ? 'Message on WhatsApp' : 'No phone number to message on WhatsApp') + '" aria-label="Message on WhatsApp">' + svg(I.whatsapp, 'tt-wa-ic') + '</button>';
// car amount mirrors dashlib/carbookings (flat, or base + km·rate; null = pending)
function carAmount(c){
  if (c.pricing_type === 'distance') return (c.distance_km == null || c.distance_km === '') ? null : (num(c.base_fare) || 0) + num(c.distance_km) * (num(c.per_km_rate) || 0);
  return num(c.flat_fare) || 0;
}

// Reuses the shared sort control's internal keys ('date'→name, 'amount'→count,
// 'added'→created_at). 'revenue' is Travellers-only: it runs the numeric path with the
// revenue accessor (see renderList), since sortRows has just one numeric slot. Default: Name A–Z.
const SORT_OPTS = [{ v:'date', l:'Name' }, { v:'revenue', l:'Revenue' }, { v:'amount', l:'Bookings' }, { v:'added', l:'Recently added' }];
const SORT_KEYS = { date: c => [(c.name || '').toLowerCase()], amount: c => c._bookings, added: c => c.created_at || '' };

export function renderTravellers(main){
  const state = { rows: null, travel: [], carb: [], payments: [], err: null, q: '', sort: { by:'date', dir:'asc' }, detail: null, form: null, page: 1, pageSize: 10 };
  const listReset = () => { state.page = 1; renderList(); };   // search/sort changed → back to page 1
  const pagerCbs = { onPage: (n) => { state.page = n; renderList(); }, onPageSize: (n) => { state.pageSize = n; state.page = 1; renderList(); } };

  function load(){
    state.rows = null; state.err = null; render();
    // customers + both booking lists (+ payments) so we can count bookings and show history.
    // (A travel-linked car inherits its parent's customer and carries no customer_id, so
    // counting travel.customer_id + standalone-car.customer_id gives distinct bookings.)
    Promise.all([get('customers'), get('travel-bookings'), get('car-bookings'), get('payments')])
      .then(([c, t, cb, p]) => {
        state.travel = t.data || []; state.carb = cb.data || []; state.payments = p.data || [];
        const tc = {}, cc = {}, rev = {};   // per-customer: travel count, car count, revenue (gross, cancelled excluded)
        state.travel.forEach(b => { if (b.customer_id != null) { tc[b.customer_id] = (tc[b.customer_id] || 0) + 1; if (!b.cancelled) rev[b.customer_id] = (rev[b.customer_id] || 0) + (num(b.booking_amount) || 0); } });
        state.carb.forEach(b => { if (b.customer_id != null) { cc[b.customer_id] = (cc[b.customer_id] || 0) + 1; if (!b.cancelled) rev[b.customer_id] = (rev[b.customer_id] || 0) + (carAmount(b) || 0); } });
        state.rows = (c.data || []).map(r => {
          const tn = tc[r.id] || 0, cn = cc[r.id] || 0;
          return { ...r, _travel: tn, _car: cn, _bookings: tn + cn, _revenue: rev[r.id] || 0 };
        });
        render();
      })
      .catch(e => { state.err = e.message || 'Could not load'; render(); });
  }

  const paidT = (id) => state.payments.reduce((s, p) => s + (p.travel_booking_id === id ? (p.amount || 0) : 0), 0);
  const paidC = (id) => state.payments.reduce((s, p) => s + (p.car_booking_id === id ? (p.amount || 0) : 0), 0);
  function statusPill(cancelled, amount, paid){
    if (cancelled) return '<span class="tt-badge done">Cancelled</span>';
    if (amount == null) return '<span class="tt-badge wait">Amount pending</span>';
    const pend = amount - paid;
    return pend <= 0 ? '<span class="tt-badge ok">Paid</span>' : '<span class="tt-badge wait">' + money(pend) + ' due</span>';
  }

  function matches(c){
    if (!state.q) return true;
    const hay = [c.name, c.phone].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(state.q.toLowerCase());
  }

  function rowHtml(c){
    const bk = c._bookings;
    const bkMain = bk === 0 ? '<span class="tt-sub">None</span>' : (bk + (bk === 1 ? ' booking' : ' bookings'));
    const bkSub = [c._travel ? c._travel + ' travel' : '', c._car ? c._car + ' car' : ''].filter(Boolean).join(' · ');
    const added = c.created_at ? (formatHouse(c.created_at.slice(0, 10)) || c.created_at.slice(0, 10)) : '';
    return '<tr data-rowopen="' + c.id + '" class="tt-row-click">' +
        '<td><div class="tt-who">' + (c.name ? esc(c.name) : '<span class="tt-sub">Unnamed</span>') + '</div></td>' +
        '<td><div class="tt-phcell">' + (c.phone ? esc(c.phone) : '<span class="tt-sub">—</span>') + ' ' + waIconBtn(c.id, canWhatsApp(c.phone)) + '</div></td>' +
        '<td>' + (c._revenue ? money(c._revenue) : '<span class="tt-sub">—</span>') + '</td>' +
        '<td><div>' + bkMain + '</div>' + (bkSub ? '<div class="tt-cellsub">' + esc(bkSub) + '</div>' : '') + '</td>' +
        '<td class="tt-tdates">' + (added ? esc(added) : '—') + '</td>' +
      '</tr>';
  }

  // ---------- detail drawer (click a row → read-only travel history, travel + car) ----------
  const dl = (pairs) => '<div class="tt-dl">' + pairs.filter(Boolean).map(([k, v]) => {
    const blank = (v == null || v === '');
    return '<div class="k">' + esc(k) + '</div><div class="v' + (blank ? ' muted' : '') + '">' + (blank ? '—' : esc(v)) + '</div>';
  }).join('') + '</div>';
  const dateKey = (b) => (b.start_date || b.end_date || b.created_at || '');
  const byDateDesc = (a, b) => (dateKey(a) < dateKey(b) ? 1 : dateKey(a) > dateKey(b) ? -1 : 0);
  function tripItem(b){
    const gross = num(b.booking_amount) || 0;
    return '<div class="tt-dhotel"><div class="hn"><span class="tt-type travel">' + esc(b.display_id) + '</span> ' +
        esc(b.itinerary || 'Trip') + ' ' + statusPill(b.cancelled, gross, paidT(b.id)) + '</div>' +
      '<div class="hs">' + esc(fmtRange(b.start_date, b.end_date)) + ' · ' + money(gross) + '</div></div>';
  }
  function carItem(b){
    const amt = carAmount(b);
    const label = [b.make, b.model].filter(Boolean).join(' ') + (b.registration_no ? ' · ' + b.registration_no : '');
    const sub = [fmtRange(b.start_date, b.end_date), (b.route || b.duty_type || ''), amt == null ? 'Amount pending' : money(amt)].filter(Boolean).join(' · ');
    return '<div class="tt-dhotel"><div class="hn"><span class="tt-type car">' + esc(b.display_id) + '</span> ' +
        esc(label || 'Car booking') + ' ' + statusPill(b.cancelled, amt, paidC(b.id)) + '</div>' +
      '<div class="hs">' + esc(sub) + '</div></div>';
  }
  const emptyLine = (t) => '<div class="tt-asub" style="padding:6px 0;">' + t + '</div>';
  function detailBody(c){
    const trips = state.travel.filter(b => b.customer_id === c.id).sort(byDateDesc);
    const cars = state.carb.filter(b => b.customer_id === c.id).sort(byDateDesc);
    const summary = dl([
      ['Total revenue', c._revenue ? money(c._revenue) : null],
      ['Bookings', c._bookings === 0 ? 'None' : (c._bookings + ' (' + c._travel + ' travel · ' + c._car + ' car)')],
      ['Added', c.created_at ? (formatHouse(c.created_at.slice(0, 10)) || c.created_at.slice(0, 10)) : null],
    ]);
    // wrap each section's items so the last .tt-dhotel is a real :last-child → its
    // bottom divider is dropped (otherwise it lingers as a stray rule before the next header).
    return summary +
      '<div class="tt-group"><h3>Travel bookings</h3><span class="rule"></span></div>' +
      '<div class="tt-bklist">' + (trips.length ? trips.map(tripItem).join('') : emptyLine('No travel bookings.')) + '</div>' +
      '<div class="tt-group"><h3>Car bookings</h3><span class="rule"></span></div>' +
      '<div class="tt-bklist">' + (cars.length ? cars.map(carItem).join('') : emptyLine('No car bookings.')) + '</div>';
  }
  function detailDrawer(d){
    const c = state.rows.find(x => String(x.id) === String(d.id));
    if (!c) return formModal({ title: 'Traveller', body: '<div class="tt-empty">This traveller is no longer here.</div>', footer: '' });
    const title = esc(c.name || 'Traveller') + (c.phone ? ' · ' + esc(c.phone) : '');
    const waBtn = '<button type="button" class="tt-btn ghost" id="tvd-wa"' + (canWhatsApp(c.phone) ? '' : ' disabled title="No phone number to message on WhatsApp"') + '>' + svg(I.whatsapp, 'tt-wa-ic') + ' WhatsApp</button>';
    return formModal({ title, body: detailBody(c), footer: waBtn + '<button type="button" class="tt-btn prim" id="tvd-close">Close</button>' });
  }
  function openDetail(id){ state.detail = { id }; state.form = null; render(); }

  // ---------- add traveller (registry-only: name + phone, no linked booking) ----------
  const field = (label, name, val, type, attrs) => '<label class="tt-field"><span>' + label + '</span>' +
    '<input type="' + type + '" data-f="' + name + '" value="' + esc(val || '') + '"' + (attrs ? ' ' + attrs : '') + '></label>';
  function travellerForm(f){
    // phone first (the registry key), then name — same order as the booking forms
    const body = '<div class="tt-custsec">' +
        '<div class="tt-fgrid">' +
          field('Phone', 'phone', f.phone, 'text', 'inputmode="numeric" data-phone placeholder="10-digit mobile"') +
          field('Name', 'name', f.name, 'text', 'placeholder="Full name"') +
        '</div>' +
        '<div class="tt-asub tt-custhint" id="tv-fhint"></div>' +
      '</div>';
    const footer = '<div class="tt-ferr" id="tv-ferr"></div>' +
      '<button class="tt-btn ghost" id="tv-cancel">Cancel</button>' +
      '<button class="tt-btn prim" id="tv-save">Add traveller</button>';
    return formModal({ title: 'New traveller', body, footer });
  }
  function doAdd(){
    const o = {}; main.querySelectorAll('.tt-fm [data-f]').forEach(i => o[i.getAttribute('data-f')] = i.value.trim());
    const ferr = main.querySelector('#tv-ferr');
    const name = o.name || '', phone = o.phone || '';
    if (!name) { ferr.textContent = 'Name is required.'; return; }
    if (phone && !DIGITS10.test(phone)) { ferr.textContent = 'Phone must be a 10-digit number.'; return; }
    if (phone && state.rows.some(r => (r.phone || '') === phone)) { ferr.textContent = 'A traveller with this phone already exists.'; return; }
    const payload = { name }; if (phone) payload.phone = phone;
    const btn = main.querySelector('#tv-save'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    post('customers', payload)
      .then(() => { state.form = null; load(); })
      .catch(e => { ferr.textContent = (e && e.data && (e.data.detail || e.data.error)) || e.message || 'Could not save';
        if (btn) { btn.disabled = false; btn.textContent = 'Add traveller'; } });
  }

  // the current filtered + sorted traveller rows (shared by the list render and the export).
  function currentRows(){
    const filtered = state.rows.filter(matches);
    return state.sort.by === 'revenue'
      ? sortRows(filtered, { by: 'amount', dir: state.sort.dir }, { ...SORT_KEYS, amount: c => c._revenue })
      : sortRows(filtered, state.sort, SORT_KEYS);
  }

  function renderList(){
    const list = main.querySelector('#tv-list'); if (!list) return;
    const rows = currentRows();
    const cnt = main.querySelector('#tv-count');
    if (cnt) cnt.textContent = '(' + rows.length + ' of ' + state.rows.length + (state.rows.length === 1 ? ' traveller' : ' travellers') + ')';
    const { slice, html } = paginate(rows, state);
    list.innerHTML = rows.length
      ? slice.map(rowHtml).join('')
      : '<tr><td colspan="5"><div class="tt-empty">No travellers' + (state.q ? ' match your search' : ' yet') + '.</div></td></tr>';
    const foot = main.querySelector('#tv-foot'); if (foot){ foot.innerHTML = html; wirePagination(foot, pagerCbs); }
    wireRows();
  }

  function render(){
    const actions = (state.rows && !state.err)
      ? '<div class="tt-actions">' +
          '<button class="tt-btn ghost" id="tv-export"' + (state.rows.length ? '' : ' disabled') + '>' + svg(I.download) + 'Export</button>' +
          '<button class="tt-btn prim" id="tv-add">' + svg(I.plus) + 'Add traveller</button></div>'
      : '';
    let h = '<div class="tt-head"><div><h1 class="tt-h1">Travellers</h1>' +
      '<div class="tt-lede">The shared customer registry — everyone on a travel or car booking. Click a traveller to see their booking history. Repeat customers link by their phone number.</div></div>' + actions + '</div>';
    if (state.form) h += travellerForm(state.form);
    else if (state.detail) h += detailDrawer(state.detail);
    if (state.err) h += '<div class="tt-card"><div class="tt-empty" style="color:var(--tt-bad)">' + esc(state.err) + '</div></div>';
    else if (!state.rows) h += '<div class="tt-card"><div class="tt-empty">brewing…</div></div>';
    else {
      h += '<div class="tt-cbfilters"><div class="tt-fhdr">Filters <span class="tt-asub" id="tv-count"></span></div>' +
        '<div class="tt-fbar">' +
          '<label class="tt-field tt-fltwide"><span>Search</span><input type="text" data-tq value="' + esc(state.q) + '" placeholder="Name or phone…"></label>' +
          sortField(SORT_OPTS, state.sort) +
        '</div></div>' +
        '<div class="tt-card tt-card-flush"><div class="tt-scrollx"><table class="tt-t">' +
          '<thead><tr><th>Name</th><th>Phone</th><th>Revenue</th><th>Bookings</th><th>Added</th></tr></thead>' +
          '<tbody id="tv-list"></tbody></table></div></div><div class="tt-foot" id="tv-foot"></div>';
    }
    main.innerHTML = h;
    wireChrome();
    if (state.rows && !state.err) renderList();
  }

  function wireChrome(){
    const sq = main.querySelector('[data-tq]');
    if (sq) sq.addEventListener('input', () => { state.q = sq.value; listReset(); });
    wireSort(main, state.sort, listReset);
    const add = main.querySelector('#tv-add');
    if (add) add.addEventListener('click', () => { state.form = { name:'', phone:'' }; state.detail = null; render(); });
    const exp = main.querySelector('#tv-export');
    if (exp && state.rows && state.rows.length) exp.addEventListener('click', () => {
      promptBookingExport('traveller', { all: state.rows, view: currentRows(), travel: state.travel, carb: state.carb, payments: state.payments });
    });
    if (state.detail){
      const cl = main.querySelector('#tvd-close'); if (cl) cl.addEventListener('click', () => { state.detail = null; render(); });
      const dw = main.querySelector('#tvd-wa'); if (dw) dw.addEventListener('click', () => { const c = state.rows.find(x => String(x.id) === String(state.detail.id)); if (c) waOpen(c); });
    }
    if (state.form){
      const cancel = main.querySelector('#tv-cancel'); if (cancel) cancel.addEventListener('click', () => { state.form = null; render(); });
      const save = main.querySelector('#tv-save'); if (save) save.addEventListener('click', doAdd);
      // strip non-digits as typed, and flag a phone that already belongs to a traveller
      const ph = main.querySelector('.tt-fm [data-f="phone"]'), hint = main.querySelector('#tv-fhint');
      if (ph){
        const refresh = () => {
          const d = ph.value.replace(/\D/g, '').slice(0, 15);
          if (ph.value !== d) ph.value = d;
          const m = DIGITS10.test(d) ? state.rows.find(r => (r.phone || '') === d) : null;
          if (hint) hint.textContent = m ? ('Already a traveller' + (m.name ? ' — ' + m.name : '') + '. Saving is blocked.') : '';
        };
        ph.addEventListener('input', refresh); refresh();
      }
    }
    syncFormModal(main, { onClose: () => { state.detail = null; state.form = null; render(); } });
  }
  function wireRows(){
    main.querySelectorAll('#tv-list tr[data-rowopen]').forEach(tr => tr.addEventListener('click', (e) => {
      if (e.target.closest('button, a, input, select, label')) return;
      openDetail(Number(tr.getAttribute('data-rowopen')));
    }));
    main.querySelectorAll('#tv-list [data-wa]').forEach(b => b.addEventListener('click', () => { const c = state.rows.find(x => String(x.id) === b.getAttribute('data-wa')); if (c) waOpen(c); }));
  }

  load();
}
