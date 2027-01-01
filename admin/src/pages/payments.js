// Payments screen — record a payment against a travel booking or a standalone car
// booking (exactly one, enforced by the DB CHECK + the Worker). pending/paid are
// FE-computed: pending = booking amount − Σ payments. Travel-origin car bookings
// take no payments (the customer pays the travel booking), so they're excluded.
import { get, post, del } from '@/api/client.js';
import { I, svg } from '@/components/icons.js';
import { sortField, wireSort, sortRows, SORT_OPTS, DEFAULT_SORT } from '@/components/sortui.js';
import { paginate, wirePagination } from '@/components/pagination.js';
import { formModal, syncFormModal } from '@/components/formmodal.js';
import { promptBookingExport } from '@/export/bookingexport.js';
import { formatHouse } from '@/lib/datefmt.js';
const SORT_KEYS = { date: p => [p.received_on || ''], amount: p => p.amount || 0 };

const esc = (s) => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const money = (n) => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const today = () => new Date().toISOString().slice(0, 10);
function carAmount(c){
  if (!c) return null;
  if (c.pricing_type === 'distance') return c.distance_km == null || c.distance_km === '' ? null : (num(c.base_fare)||0) + num(c.distance_km)*(num(c.per_km_rate)||0);
  return num(c.flat_fare) || 0;
}

export function renderPayments(main){
  const state = { travel: null, carb: [], rows: [], err: null, form: null, detail: null, confirmDel: null, q: '', sort: DEFAULT_SORT(), page: 1, pageSize: 10 };
  const listReset = () => { state.page = 1; renderList(); };   // search/sort changed → back to page 1
  const pagerCbs = { onPage: (n) => { state.page = n; renderList(); }, onPageSize: (n) => { state.pageSize = n; state.page = 1; renderList(); } };

  function load(){
    state.travel = null; state.err = null; render();
    Promise.all([get('travel-bookings'), get('car-bookings'), get('payments')])
      .then(([t, c, p]) => { state.travel = t.data; state.carb = c.data; state.rows = p.data; render(); })
      .catch(e => { state.err = e.message || 'Could not load'; render(); });
  }

  // ---- lookups + pending ----
  const paidT = (id) => state.rows.reduce((s, p) => s + (p.travel_booking_id === id ? (p.amount||0) : 0), 0);
  const paidC = (id) => state.rows.reduce((s, p) => s + (p.car_booking_id === id ? (p.amount||0) : 0), 0);
  const travelById = (id) => (state.travel || []).find(b => b.id === id);
  const carById = (id) => state.carb.find(c => c.id === id);
  const grossT = (b) => num(b.booking_amount) || 0;
  function pendingOf(type, b){
    if (type === 'car') { const a = carAmount(b); return a == null ? null : a - paidC(b.id); }
    return grossT(b) - paidT(b.id);
  }
  const bookingLabel = (type, b) => b.display_id + ' · ' + (type === 'car'
    ? (b.customer_name || (b.route || b.duty_type || 'Car') + (b.registration_no ? ' · ' + b.registration_no : ''))
    : (b.customer_name || 'Traveller'));

  // ---------- form ----------
  // a booking is "due" when it has a known, positive outstanding balance (paid and
  // amount-pending/distance-unknown bookings are excluded from the only-due view).
  const isDue = (type, b) => { const p = pendingOf(type, b); return p != null && p > 0; };
  function bookingOptions(type, sel, onlyDue){
    let list = type === 'car'
      ? state.carb.filter(c => c.origin === 'standalone' && !c.cancelled)
      : (state.travel || []).filter(b => !b.cancelled);
    if (onlyDue) list = list.filter(b => isDue(type, b));
    const ph = (onlyDue && list.length === 0) ? 'No bookings due — turn off the filter to see all' : 'Select booking…';
    return '<option value="">' + esc(ph) + '</option>' + list.map(b => {
      const pend = pendingOf(type, b);
      const tail = pend == null ? ' — amount pending' : (pend <= 0 ? ' — paid' : ' — ' + money(pend) + ' due');
      return '<option value="' + b.id + '"' + (String(b.id) === String(sel) ? ' selected' : '') + '>' + esc(bookingLabel(type, b) + tail) + '</option>';
    }).join('');
  }
  function pendingHint(f){
    if (!f.booking_id) return '';
    const b = f.type === 'car' ? carById(Number(f.booking_id)) : travelById(Number(f.booking_id));
    if (!b) return '';
    const pend = pendingOf(f.type, b);
    if (pend == null) return '<span class="tt-badge wait">Amount pending — enter distance first</span>';
    return pend <= 0 ? '<span class="tt-badge ok">Fully paid</span>'
                     : '<span class="tt-asub">Outstanding <b>' + money(pend) + '</b></span> <button class="tt-abtn soft" id="pm-full" type="button">Pay full</button>';
  }
  function paymentForm(f){
    const body =
      '<div class="tt-fgrid">' +
        '<label class="tt-field"><span>Against</span><select data-pf="type"><option value="travel"' + (f.type !== 'car' ? ' selected' : '') + '>Travel booking</option><option value="car"' + (f.type === 'car' ? ' selected' : '') + '>Car booking</option></select></label>' +
        '<label class="tt-field"><span>Booking</span><select data-pf="booking_id">' + bookingOptions(f.type, f.booking_id, f.only_due) + '</select></label>' +
        '<label class="tt-switch"><input type="checkbox" data-pf="only_due"' + (f.only_due ? ' checked' : '') + '><span class="tt-switch-track"><span class="tt-switch-thumb"></span></span><span>Show only due payments</span></label>' +
        '<label class="tt-field"><span>Amount</span><input type="number" min="0" step="1" inputmode="numeric" data-pf="amount" value="' + esc(f.amount == null ? '' : f.amount) + '" placeholder="₹"></label>' +
        '<label class="tt-field"><span>Received on</span><input type="date" data-pf="received_on" value="' + esc(f.received_on || today()) + '"></label>' +
        '<label class="tt-field"><span>Note</span><input type="text" data-pf="note" value="' + esc(f.note || '') + '" placeholder="e.g. advance, UPI"></label>' +
      '</div>' +
      '<div class="tt-pmhint" id="pm-hint">' + pendingHint(f) + '</div>';
    const footer =
      '<div class="tt-ferr" id="pm-ferr"></div>' +
      '<button class="tt-btn ghost" id="pm-cancel">Cancel</button>' +
      '<button class="tt-btn prim" id="pm-save">Record payment</button>';
    return formModal({ title: 'Record payment', body, footer });
  }

  // ---------- list ----------
  function matches(p){
    if (!state.q) return true;
    const b = p.travel_booking_id ? travelById(p.travel_booking_id) : carById(p.car_booking_id);
    const type = p.travel_booking_id ? 'travel' : 'car';
    const hay = [b && bookingLabel(type, b), p.note, p.received_on, p.amount].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(state.q.toLowerCase());
  }
  function rowHtml(p){
    const isTravel = !!p.travel_booking_id;
    const b = isTravel ? travelById(p.travel_booking_id) : carById(p.car_booking_id);
    const ref = b ? bookingLabel(isTravel ? 'travel' : 'car', b) : (isTravel ? 'Travel #' + p.travel_booking_id : 'Car #' + p.car_booking_id);
    const acts = state.confirmDel === p.id
      ? '<span class="tt-asub" style="margin:0 6px 0 0;">Delete?</span><button class="tt-abtn soft" data-dcancel="' + p.id + '">No</button> <button class="tt-abtn danger" data-dok="' + p.id + '">Yes</button>'
      : '<button class="tt-abtn danger" data-del="' + p.id + '">Delete</button>';
    return '<tr data-rowopen="' + p.id + '" class="tt-row-click">' +
        '<td class="tt-tnum"><span class="tt-amt">' + money(p.amount) + '</span></td>' +
        '<td><span class="tt-type ' + (isTravel ? 'travel' : 'car') + '">' + (isTravel ? 'Travel' : 'Car') + '</span></td>' +
        '<td class="tt-cellmain">' + esc(ref) + '</td>' +
        '<td class="tt-tdates">' + (p.received_on ? esc(formatHouse(p.received_on) || p.received_on) : '—') + '</td>' +
        '<td class="tt-cellsub-td">' + (p.note ? esc(p.note) : '—') + '</td>' +
        '<td class="tt-tact">' + acts + '</td>' +
      '</tr>';
  }
  function renderList(){
    const list = main.querySelector('#pm-list'); if (!list) return;
    const rows = sortRows(state.rows.filter(matches), state.sort, SORT_KEYS);
    const cnt = main.querySelector('#pm-count'); if (cnt) cnt.textContent = '(' + rows.length + ' of ' + state.rows.length + (state.rows.length === 1 ? ' payment' : ' payments') + ')';
    const { slice, html } = paginate(rows, state);
    list.innerHTML = rows.length ? slice.map(rowHtml).join('') : '<tr><td colspan="6"><div class="tt-empty">No payments' + (state.q ? ' match your search' : ' yet') + '.</div></td></tr>';
    const foot = main.querySelector('#pm-foot'); if (foot){ foot.innerHTML = html; wirePagination(foot, pagerCbs); }
    wireRows();
  }

  // ---------- detail drawer (click a row → view-all + linked booking context → delete) ----------
  // Payments have no edit (create + delete only), so the drawer shows the payment plus the
  // booking's total / paid / pending, with Delete morphing to a confirm step. No fetch.
  const dl = (pairs) => '<div class="tt-dl">' + pairs.filter(Boolean).map(([k, v]) => {
    const blank = (v == null || v === '');
    return '<div class="k">' + esc(k) + '</div><div class="v' + (blank ? ' muted' : '') + '">' + (blank ? '—' : esc(v)) + '</div>';
  }).join('') + '</div>';
  function detailBody(p){
    const isTravel = !!p.travel_booking_id;
    const b = isTravel ? travelById(p.travel_booking_id) : carById(p.car_booking_id);
    const top = '<div class="tt-dtop"><span class="tt-type ' + (isTravel ? 'travel' : 'car') + '">' + (isTravel ? 'Travel' : 'Car') + '</span></div>';
    const pay = dl([
      ['Amount', money(p.amount)],
      ['Received', p.received_on ? (formatHouse(p.received_on) || p.received_on) : null],
      ['Note', p.note],
    ]);
    let bookingDl;
    if (b){
      const amt = isTravel ? grossT(b) : carAmount(b);
      const paid = isTravel ? paidT(b.id) : paidC(b.id);
      const pend = amt == null ? null : amt - paid;
      bookingDl = dl([
        ['Booking', b.display_id],
        [isTravel ? 'Customer' : 'Passenger', isTravel ? b.customer_name : (b.customer_name || ((b.route || b.duty_type || '') + (b.registration_no ? ' · ' + b.registration_no : '')))],
        ['Booking amount', amt == null ? 'Pending' : money(amt)],
        ['Paid so far', money(paid)],
        ['Pending', pend == null ? 'Pending' : money(pend <= 0 ? 0 : pend)],
      ]);
    } else {
      bookingDl = '<div class="tt-asub" style="padding:6px 0;">Linked booking not found.</div>';
    }
    return top +
      '<div class="tt-group"><h3>Payment</h3><span class="rule"></span></div>' + pay +
      '<div class="tt-group"><h3>Booking</h3><span class="rule"></span></div>' + bookingDl;
  }
  function detailFooter(){
    return '<div class="tt-ferr" id="pd-err"></div>' +
      '<button class="tt-btn ghost" id="pd-del" style="color:var(--tt-bad);">Delete payment</button>';
  }
  function delStepBody(p){
    return '<div class="tt-asub" style="font-size:14px;color:var(--tt-ink);font-weight:650;margin-bottom:4px;">Delete this payment?</div>' +
      '<div class="tt-asub">' + money(p.amount) + ' received on ' + esc(formatHouse(p.received_on) || p.received_on || '—') + '. This can’t be undone.</div>';
  }
  function delStepFooter(){
    return '<button class="tt-btn ghost" id="pd-keep">Keep payment</button>' +
      '<button class="tt-btn prim" id="pd-ok" style="background:var(--tt-bad);">Delete payment</button>';
  }
  function detailDrawer(d){
    const p = state.rows.find(x => String(x.id) === String(d.id));
    if (!p) return formModal({ title: 'Payment', body: '<div class="tt-empty">This payment is no longer here.</div>', footer: '' });
    if (d.mode === 'del') return formModal({ title: 'Delete payment', body: delStepBody(p), footer: delStepFooter() });
    return formModal({ title: 'Payment · ' + money(p.amount), body: detailBody(p), footer: detailFooter() });
  }
  function openDetail(id){ state.form = null; state.confirmDel = null; state.detail = { id, mode: 'detail' }; render(); }

  // ---------- render ----------
  function render(){
    const canExport = !!(state.rows && state.rows.length);
    let h = '<div class="tt-head"><div><h1 class="tt-h1">Payments</h1>' +
      '<div class="tt-lede">Money received against a travel or car booking. Pending is the booking amount minus payments.</div></div>' +
      '<div class="tt-actions">' +
        '<button class="tt-btn ghost" id="pm-export"' + (canExport ? '' : ' disabled') + '>' + svg(I.download) + 'Export</button>' +
        '<button class="tt-btn prim" id="pm-add">' + svg(I.plus) + 'Record payment</button></div></div>';
    if (state.form) h += paymentForm(state.form);
    else if (state.detail) h += detailDrawer(state.detail);
    if (state.err) h += '<div class="tt-card"><div class="tt-empty" style="color:var(--tt-bad)">' + esc(state.err) + '</div></div>';
    else if (!state.travel) h += '<div class="tt-card"><div class="tt-empty">Loading…</div></div>';
    else {
      h += '<div class="tt-cbfilters"><div class="tt-fhdr">Filters <span class="tt-asub" id="pm-count"></span></div>' +
        '<div class="tt-fbar">' + sortField(SORT_OPTS, state.sort) + '<label class="tt-field tt-fltwide"><span>Search</span><input type="text" data-pq value="' + esc(state.q) + '" placeholder="booking, note, date, amount…"></label></div></div>' +
        '<div class="tt-card tt-card-flush"><div class="tt-scrollx"><table class="tt-t">' +
          '<thead><tr><th>Amount</th><th>Type</th><th>Booking</th><th>Received</th><th>Note</th><th></th></tr></thead>' +
          '<tbody id="pm-list"></tbody></table></div></div><div class="tt-foot" id="pm-foot"></div>';
    }
    main.innerHTML = h;
    wireChrome();
    if (state.travel && !state.err) renderList();
  }

  // ---------- wiring ----------
  function readForm(){ const o = {}; main.querySelectorAll('[data-pf]').forEach(i => o[i.getAttribute('data-pf')] = i.type === 'checkbox' ? i.checked : i.value); return o; }
  function syncForm(){ if (state.form) Object.assign(state.form, readForm()); }
  function wireChrome(){
    const q = (s) => main.querySelector(s);
    const add = q('#pm-add'); if (add) add.addEventListener('click', () => { state.form = { type:'travel', booking_id:'', amount:'', received_on: today(), note:'', only_due: true }; render(); });
    const expBtn = q('#pm-export'); if (expBtn && state.rows && state.rows.length) expBtn.addEventListener('click', () => {
      const view = sortRows(state.rows.filter(matches), state.sort, SORT_KEYS);
      promptBookingExport('payment', { all: state.rows, view, travel: state.travel, carb: state.carb, payments: state.rows });
    });
    const cancel = q('#pm-cancel'); if (cancel) cancel.addEventListener('click', () => { state.form = null; render(); });
    const save = q('#pm-save'); if (save) save.addEventListener('click', doSave);
    const type = q('[data-pf="type"]'); if (type) type.addEventListener('change', () => { syncForm(); state.form.type = type.value; state.form.booking_id = ''; render(); });
    const bk = q('[data-pf="booking_id"]'); if (bk) bk.addEventListener('change', () => {
      syncForm();
      const b = state.form.type === 'car' ? carById(Number(state.form.booking_id)) : travelById(Number(state.form.booking_id));
      const pend = b ? pendingOf(state.form.type, b) : null;
      if (pend != null && pend > 0) { state.form.amount = pend; const a = q('[data-pf="amount"]'); if (a) a.value = pend; }
      const hint = q('#pm-hint'); if (hint) hint.innerHTML = pendingHint(state.form);
      const full = q('#pm-full'); if (full) full.addEventListener('click', () => { if (pend > 0) { state.form.amount = pend; const a = q('[data-pf="amount"]'); if (a) a.value = pend; } });
    });
    const due = q('[data-pf="only_due"]'); if (due) due.addEventListener('change', () => {
      syncForm();                                      // captures the new checkbox state into state.form.only_due
      if (state.form.booking_id) {                     // drop the selection if the filter now hides it
        const b = state.form.type === 'car' ? carById(Number(state.form.booking_id)) : travelById(Number(state.form.booking_id));
        if (state.form.only_due && !(b && isDue(state.form.type, b))) { state.form.booking_id = ''; state.form.amount = ''; }
      }
      render();
    });
    const full0 = q('#pm-full'); if (full0) full0.addEventListener('click', () => {
      const b = state.form.type === 'car' ? carById(Number(state.form.booking_id)) : travelById(Number(state.form.booking_id));
      const pend = b ? pendingOf(state.form.type, b) : null; if (pend > 0) { state.form.amount = pend; const a = q('[data-pf="amount"]'); if (a) a.value = pend; }
    });
    const sq = q('[data-pq]'); if (sq) sq.addEventListener('input', () => { state.q = sq.value; listReset(); });
    wireSort(main, state.sort, listReset);
    // detail drawer actions
    if (state.detail){
      const d = state.detail;
      const pdd = q('#pd-del'); if (pdd) pdd.addEventListener('click', () => { d.mode = 'del'; render(); });
      const pdk = q('#pd-keep'); if (pdk) pdk.addEventListener('click', () => { d.mode = 'detail'; render(); });
      const pdo = q('#pd-ok'); if (pdo) pdo.addEventListener('click', () => doDelete(d.id, pdo));
    }
    syncFormModal(main, { onClose: () => { state.form = null; state.detail = null; render(); } });
  }
  function wireRows(){
    // click a row (anywhere but its inline Delete control) → open the detail drawer
    main.querySelectorAll('#pm-list tr[data-rowopen]').forEach(tr => tr.addEventListener('click', (e) => {
      if (e.target.closest('button, a, input, select, label')) return;
      openDetail(Number(tr.getAttribute('data-rowopen')));
    }));
    main.querySelectorAll('#pm-list [data-del]').forEach(b => b.addEventListener('click', () => { state.confirmDel = Number(b.getAttribute('data-del')); renderList(); }));
    main.querySelectorAll('#pm-list [data-dcancel]').forEach(b => b.addEventListener('click', () => { state.confirmDel = null; renderList(); }));
    main.querySelectorAll('#pm-list [data-dok]').forEach(b => b.addEventListener('click', () => doDelete(Number(b.getAttribute('data-dok')), b)));
  }

  function doSave(){
    syncForm();
    const f = state.form, err = main.querySelector('#pm-ferr'); err.textContent = '';
    if (!f.booking_id) { err.textContent = 'Pick a booking.'; return; }
    if (num(f.amount) == null || num(f.amount) <= 0) { err.textContent = 'Enter an amount greater than zero.'; return; }
    if (!Number.isInteger(num(f.amount))) { err.textContent = 'Enter a whole rupee amount — no decimals.'; return; }
    if (!f.received_on) { err.textContent = 'Pick the received date.'; return; }
    const payload = { amount: num(f.amount), received_on: f.received_on, note: (f.note || '').trim() || null };
    if (f.type === 'car') payload.car_booking_id = Number(f.booking_id); else payload.travel_booking_id = Number(f.booking_id);
    const btn = main.querySelector('#pm-save'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    post('payments', payload)
      .then(() => { state.form = null; load(); })
      .catch(e => { err.textContent = (e && e.data && (e.data.detail || e.data.error)) || e.message || 'Could not save';
        if (btn) { btn.disabled = false; btn.textContent = 'Record payment'; } });
  }
  function doDelete(id, btn){
    if (btn) { btn.disabled = true; btn.textContent = 'Deleting…'; }
    del('payments/' + id).then(() => { state.confirmDel = null; state.detail = null; load(); }).catch(() => { state.confirmDel = null; state.detail = null; load(); });
  }

  load();
}
