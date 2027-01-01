// Expenses screen — a cost is either a Car expense (reduces the car pot) or a
// Travel/agency expense (reduces the travel pot); the category lives on the
// expense, not on individual line items. A cost is either paid by a partner (who
// is then reimbursed) or paid straight from the pot (paid_by_user_id = null → no
// reimbursement, the pot just drops). Pot payer and category stay locked together.
// All straightforward CRUD against /admin/expenses.
import { get, post, patch, del } from '@/api/client.js';
import { I, svg } from '@/components/icons.js';
import { sortField, wireSort, sortRows, SORT_OPTS, DEFAULT_SORT } from '@/components/sortui.js';
import { paginate, wirePagination } from '@/components/pagination.js';
import { formModal, syncFormModal } from '@/components/formmodal.js';
import { promptBookingExport } from '@/export/bookingexport.js';
import { formatHouse } from '@/lib/datefmt.js';
const SORT_KEYS = { date: e => [e.date || ''], amount: e => e.amount || 0 };

const esc = (s) => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const money = (n) => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const today = () => new Date().toISOString().slice(0, 10);
const REASONS = ['Tax','Insurance','Service','VLTD Recharge','Oil Refill','EMI','Miscellaneous'];
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const monthLabel = (m) => { const [y, mo] = m.split('-'); return MONTHS[Number(mo) - 1] + ' ' + y; };
const CATS = { car: 'Car', agency: 'Travel' };     // stored value → label (agency = travel pot)
const catLabel = (c) => CATS[c] || c;

export function renderExpenses(main){
  const state = { rows: null, users: [], err: null, form: null, detail: null, confirmDel: null,
                  filters: { q:'', category:'', paid_by:'', month:'' }, sort: DEFAULT_SORT(), page: 1, pageSize: 10 };
  const listReset = () => { state.page = 1; renderList(); };   // filters/sort changed → back to page 1
  const pagerCbs = { onPage: (n) => { state.page = n; renderList(); }, onPageSize: (n) => { state.pageSize = n; state.page = 1; renderList(); } };

  function load(){
    state.rows = null; state.err = null; render();
    Promise.all([get('expenses'), get('users')])
      .then(([e, u]) => { state.rows = e.data; state.users = u.data; render(); })
      .catch(er => { state.err = er.message || 'Could not load'; render(); });
  }
  const userName = (id) => { const u = state.users.find(x => x.id === id); return u ? u.name : ('#' + id); };
  // who paid: a partner's name, or the pot it came out of (pot = the category's pot)
  const payerLabel = (e) => e.paid_by_user_id != null ? (e.paid_by_name || userName(e.paid_by_user_id)) : (e.category === 'agency' ? 'Travel pot' : 'Car pot');

  // ---------- form ----------
  const opt = (v, label, sel) => '<option value="' + esc(v) + '"' + (String(sel) === String(v) ? ' selected' : '') + '>' + esc(label) + '</option>';
  function payerOptions(sel){
    const list = state.users.filter(u => u.active || String(u.id) === String(sel));
    return '<option value="">Select payer…</option>' +
      '<optgroup label="Pay from a pot (no reimbursement)">' +
        opt('pot:car', 'Car Pot', sel) + opt('pot:agency', 'Travel Pot', sel) +
      '</optgroup>' +
      '<optgroup label="Reimburse a partner">' + list.map(u => opt(u.id, u.name, sel)).join('') + '</optgroup>';
  }
  function expenseForm(f){
    const body =
      '<div class="tt-fgrid">' +
        '<label class="tt-field"><span>Date</span><input type="date" data-f="date" value="' + esc(f.date || today()) + '"></label>' +
        '<label class="tt-field"><span>Amount</span><input type="number" min="0" step="1" inputmode="numeric" data-f="amount" value="' + esc(f.amount == null ? '' : f.amount) + '" placeholder="₹"></label>' +
        '<label class="tt-field"><span>Category</span><select data-f="category"><option value="car"' + (f.category !== 'agency' ? ' selected' : '') + '>Car (car pot)</option><option value="agency"' + (f.category === 'agency' ? ' selected' : '') + '>Travel (travel pot)</option></select></label>' +
        '<label class="tt-field"><span>Reason</span><select data-f="reason"><option value="">— none —</option>' + REASONS.map(r => opt(r, r, f.reason)).join('') + '</select></label>' +
        '<label class="tt-field"><span>Paid by</span><select data-f="paid_by_user_id">' + payerOptions(f.paid_by_user_id) + '</select></label>' +
        '<label class="tt-field"><span>Remarks</span><input type="text" data-f="remarks" value="' + esc(f.remarks || '') + '" placeholder="Notes"></label>' +
      '</div>' +
      '<div class="tt-exnote">' + svg(I.doc, 'tt-exnote-ic') + '<span>Record only overhead/operational costs here (tax, insurance, service, EMI, fuel…). Don’t re-enter a booking’s own cost-except-car, commission, toll or driver cost — those are already deducted inside that booking’s net.</span></div>';
    const footer =
      '<div class="tt-ferr" id="ex-ferr"></div>' +
      '<button class="tt-btn ghost" id="ex-cancel">Cancel</button>' +
      '<button class="tt-btn prim" id="ex-save">' + (f.id ? 'Save' : 'Add expense') + '</button>';
    return formModal({ title: (f.id ? 'Edit expense' : 'Add expense'), body, footer });
  }

  // ---------- filters + list ----------
  function matches(e){
    const f = state.filters;
    if (f.category && e.category !== f.category) return false;
    if (f.paid_by){
      if (f.paid_by.startsWith('pot:')){
        const wantCat = f.paid_by === 'pot:agency' ? 'agency' : 'car';
        if (!(e.paid_by_user_id == null && e.category === wantCat)) return false;
      } else if (String(e.paid_by_user_id) !== f.paid_by) return false;
    }
    if (f.month && !String(e.date || '').startsWith(f.month)) return false;
    if (f.q){ const hay = [e.reason, e.remarks, payerLabel(e), e.date, e.amount, catLabel(e.category)].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(f.q.toLowerCase())) return false; }
    return true;
  }
  function filterBar(){
    const f = state.filters;
    const payers = {}; (state.rows || []).forEach(e => { if (e.paid_by_user_id != null && !payers[e.paid_by_user_id]) payers[e.paid_by_user_id] = e.paid_by_name || userName(e.paid_by_user_id); });
    const potCats = new Set((state.rows || []).filter(e => e.paid_by_user_id == null).map(e => e.category));
    const potOpts = (potCats.has('car') ? opt('pot:car', 'Car Pot', f.paid_by) : '') + (potCats.has('agency') ? opt('pot:agency', 'Travel Pot', f.paid_by) : '');
    const payerOpts = '<option value="">All payers</option>' + potOpts + Object.keys(payers).map(id => opt(id, payers[id], f.paid_by)).join('');
    const months = [...new Set((state.rows || []).map(e => String(e.date || '').slice(0, 7)).filter(m => /^\d{4}-\d{2}$/.test(m)))].sort().reverse();
    const monthOpts = '<option value="">All months</option>' + months.map(m => opt(m, monthLabel(m), f.month)).join('');
    const anyActive = Object.values(f).some(Boolean);
    const items =
      sortField(SORT_OPTS, state.sort) +
      '<label class="tt-field"><span>Category</span><select data-flt="category"><option value="">All</option>' + opt('car','Car',f.category) + opt('agency','Travel',f.category) + '</select></label>' +
      '<label class="tt-field"><span>Paid by</span><select data-flt="paid_by">' + payerOpts + '</select></label>' +
      '<label class="tt-field"><span>Month</span><select data-flt="month">' + monthOpts + '</select></label>' +
      '<label class="tt-field tt-fltwide"><span>Search</span><input type="text" data-flt="q" value="' + esc(f.q) + '" placeholder="reason, partner, remarks…"></label>' +
      '<button class="tt-abtn soft tt-fmorebtn" id="ex-clear"' + (anyActive ? '' : ' disabled') + '>Reset filters</button>';
    return '<div class="tt-cbfilters"><div class="tt-fhdr">Filters <span class="tt-asub" id="ex-count"></span></div><div class="tt-fbar">' + items + '</div></div>';
  }
  function rowHtml(e){
    const acts = state.confirmDel === e.id
      ? '<span class="tt-asub" style="margin:0 6px 0 0;">Delete?</span><button class="tt-abtn soft" data-dcancel="' + e.id + '">No</button> <button class="tt-abtn danger" data-dok="' + e.id + '">Yes</button>'
      : '<button class="tt-abtn soft" data-edit="' + e.id + '">Edit</button> <button class="tt-abtn danger" data-del="' + e.id + '">Delete</button>';
    const remarks = e.remarks ? '<div class="tt-cellsub" title="' + esc(e.remarks) + '">' + esc(e.remarks) + '</div>' : '';
    return '<tr data-rowopen="' + e.id + '" class="tt-row-click">' +
        '<td class="tt-tnum"><span class="tt-amt">' + money(e.amount) + '</span></td>' +
        '<td><span class="tt-type ' + (e.category === 'agency' ? 'travel' : 'car') + '">' + esc(catLabel(e.category)) + '</span></td>' +
        '<td class="tt-tdates">' + (e.date ? esc(formatHouse(e.date) || e.date) : '—') + '</td>' +
        '<td>' + esc(e.reason || '—') + remarks + '</td>' +
        '<td>' + (e.paid_by_user_id != null ? 'By ' : 'From ') + esc(payerLabel(e)) + '</td>' +
        '<td class="tt-tact">' + acts + '</td>' +
      '</tr>';
  }
  function renderList(){
    const list = main.querySelector('#ex-list'); if (!list) return;
    const rows = sortRows(state.rows.filter(matches), state.sort, SORT_KEYS);
    const car = rows.filter(e => e.category !== 'agency').reduce((s, e) => s + (e.amount||0), 0);
    const agency = rows.filter(e => e.category === 'agency').reduce((s, e) => s + (e.amount||0), 0);
    const cnt = main.querySelector('#ex-count'); if (cnt) cnt.textContent = '(' + rows.length + ' of ' + state.rows.length + (state.rows.length === 1 ? ' expense' : ' expenses') + ')';
    const tot = main.querySelector('#ex-totals'); if (tot) tot.innerHTML = 'Car pot <b>−' + money(car) + '</b> · Travel pot <b>−' + money(agency) + '</b>';
    const { slice, html } = paginate(rows, state);
    list.innerHTML = rows.length ? slice.map(rowHtml).join('') : '<tr><td colspan="6"><div class="tt-empty">No expenses' + (Object.values(state.filters).some(Boolean) ? ' match these filters' : ' yet') + '.</div></td></tr>';
    const foot = main.querySelector('#ex-foot'); if (foot){ foot.innerHTML = html; wirePagination(foot, pagerCbs); }
    wireRows();
  }

  // ---------- detail drawer (click a row → view-all → morph to edit / delete) ----------
  // The expenses list row already carries every field, so no fetch. Edit morphs in place
  // (its Cancel returns here via _returnDetail); Delete morphs to a confirm step.
  const dl = (pairs) => '<div class="tt-dl">' + pairs.filter(Boolean).map(([k, v]) => {
    const blank = (v == null || v === '');
    return '<div class="k">' + esc(k) + '</div><div class="v' + (blank ? ' muted' : '') + '">' + (blank ? '—' : esc(v)) + '</div>';
  }).join('') + '</div>';
  function detailBody(e){
    const top = '<div class="tt-dtop"><span class="tt-type ' + (e.category === 'agency' ? 'travel' : 'car') + '">' + esc(catLabel(e.category)) + '</span></div>';
    const info = dl([
      ['Amount', money(e.amount)],
      ['Category', catLabel(e.category) + (e.category === 'agency' ? ' (travel pot)' : ' (car pot)')],
      ['Date', e.date ? (formatHouse(e.date) || e.date) : null],
      ['Reason', e.reason],
      ['Paid', (e.paid_by_user_id != null ? 'By ' : 'From ') + payerLabel(e)],
      ['Remarks', e.remarks],
    ]);
    return top + '<div class="tt-group"><h3>Expense</h3><span class="rule"></span></div>' + info;
  }
  function detailFooter(){
    return '<div class="tt-ferr" id="exd-err"></div>' +
      '<button class="tt-btn ghost" id="exd-del" style="color:var(--tt-bad);">Delete</button>' +
      '<button class="tt-btn prim" id="exd-edit">Edit</button>';
  }
  function delStepBody(e){
    return '<div class="tt-asub" style="font-size:14px;color:var(--tt-ink);font-weight:650;margin-bottom:4px;">Delete this expense?</div>' +
      '<div class="tt-asub">' + money(e.amount) + ' · ' + esc(catLabel(e.category)) + (e.date ? ' · ' + esc(formatHouse(e.date) || e.date) : '') + '. This can’t be undone.</div>';
  }
  function delStepFooter(){
    return '<button class="tt-btn ghost" id="exd-keep">Keep expense</button>' +
      '<button class="tt-btn prim" id="exd-ok" style="background:var(--tt-bad);">Delete expense</button>';
  }
  function detailDrawer(d){
    const e = state.rows && state.rows.find(x => String(x.id) === String(d.id));
    if (!e) return formModal({ title: 'Expense', body: '<div class="tt-empty">This expense is no longer here.</div>', footer: '' });
    if (d.mode === 'del') return formModal({ title: 'Delete expense', body: delStepBody(e), footer: delStepFooter() });
    return formModal({ title: 'Expense · ' + money(e.amount), body: detailBody(e), footer: detailFooter() });
  }
  function openDetail(id){ state.form = null; state.confirmDel = null; state.detail = { id, mode: 'detail' }; render(); }
  function openEditFromDetail(id){
    const e = state.rows.find(x => String(x.id) === String(id)); if (!e) return;
    state.form = { id: e.id, date: e.date || '', amount: e.amount ?? '', category: e.category, reason: e.reason || '',
      paid_by_user_id: e.paid_by_user_id != null ? e.paid_by_user_id : ('pot:' + (e.category === 'agency' ? 'agency' : 'car')), remarks: e.remarks || '',
      _returnDetail: { id, mode: 'detail' } };  // Cancel morphs back to detail
    state.confirmDel = null; state.detail = null; render();
  }

  function render(){
    const canExport = !!(state.rows && state.rows.length);
    let h = '<div class="tt-head"><div><h1 class="tt-h1">Expenses</h1>' +
      '<div class="tt-lede">Car or travel costs — paid by a partner (then reimbursed) or straight from the pot. Car expenses reduce the car pot, travel expenses the travel pot.</div></div>' +
      '<div class="tt-actions">' +
        '<button class="tt-btn ghost" id="ex-export"' + (canExport ? '' : ' disabled') + '>' + svg(I.download) + 'Export</button>' +
        '<button class="tt-btn prim" id="ex-add">' + svg(I.plus) + 'Add expense</button></div></div>';
    if (state.form) h += expenseForm(state.form);
    else if (state.detail) h += detailDrawer(state.detail);
    if (state.err) h += '<div class="tt-card"><div class="tt-empty" style="color:var(--tt-bad)">' + esc(state.err) + '</div></div>';
    else if (!state.rows) h += '<div class="tt-card"><div class="tt-empty">Loading…</div></div>';
    else {
      h += filterBar() + '<div class="tt-exsum" id="ex-totals"></div>' +
        '<div class="tt-card tt-card-flush"><div class="tt-scrollx"><table class="tt-t">' +
        '<thead><tr><th>Amount</th><th>Category</th><th>Date</th><th>Reason</th><th>Paid</th><th></th></tr></thead>' +
        '<tbody id="ex-list"></tbody></table></div></div><div class="tt-foot" id="ex-foot"></div>';
    }
    main.innerHTML = h;
    wireChrome();
    if (state.rows && !state.err) renderList();
  }

  // ---------- wiring ----------
  function readForm(){ const o = {}; main.querySelectorAll('[data-f]').forEach(i => o[i.getAttribute('data-f')] = i.value); return o; }
  function wireChrome(){
    const q = (s) => main.querySelector(s);
    const add = q('#ex-add'); if (add) add.addEventListener('click', () => { state.form = { date: today(), category:'car' }; render(); });
    const expBtn = q('#ex-export'); if (expBtn && state.rows && state.rows.length) expBtn.addEventListener('click', () => {
      const view = sortRows(state.rows.filter(matches), state.sort, SORT_KEYS);
      promptBookingExport('expense', { all: state.rows, view, users: state.users });
    });
    const cancel = q('#ex-cancel'); if (cancel) cancel.addEventListener('click', () => {
      const rd = state.form && state.form._returnDetail;   // opened from the detail drawer → morph back to it
      state.form = null;
      if (rd) { rd.mode = 'detail'; state.detail = rd; }
      render();
    });
    const save = q('#ex-save'); if (save) save.addEventListener('click', doSave);
    // keep Category locked to the pot when a pot is the payer (pot ↔ category stay in step)
    const payBy = q('[data-f="paid_by_user_id"]'), catSel = q('[data-f="category"]');
    if (payBy && catSel){
      const sync = () => { const v = payBy.value;
        if (v === 'pot:car' || v === 'pot:agency'){ catSel.value = v === 'pot:agency' ? 'agency' : 'car'; catSel.disabled = true; catSel.title = 'Set by the pot you chose as payer'; }
        else { catSel.disabled = false; catSel.title = ''; } };
      payBy.addEventListener('change', sync); sync();
    }
    main.querySelectorAll('[data-flt]').forEach(el => {
      const ev = (el.tagName === 'SELECT' || el.type === 'month') ? 'change' : 'input';
      el.addEventListener(ev, () => { state.filters[el.getAttribute('data-flt')] = el.value; const c = q('#ex-clear'); if (c) c.disabled = !Object.values(state.filters).some(Boolean); listReset(); });
    });
    wireSort(main, state.sort, listReset);
    const clr = q('#ex-clear'); if (clr) clr.addEventListener('click', () => { state.filters = { q:'', category:'', paid_by:'', month:'' }; state.page = 1; render(); });
    // detail drawer actions
    if (state.detail){
      const d = state.detail;
      const ede = q('#exd-edit'); if (ede) ede.addEventListener('click', () => openEditFromDetail(d.id));
      const edd = q('#exd-del'); if (edd) edd.addEventListener('click', () => { d.mode = 'del'; render(); });
      const edk = q('#exd-keep'); if (edk) edk.addEventListener('click', () => { d.mode = 'detail'; render(); });
      const edo = q('#exd-ok'); if (edo) edo.addEventListener('click', () => doDelete(d.id, edo));
    }
    syncFormModal(main, { onClose: () => { state.form = null; state.detail = null; render(); } });
  }
  function wireRows(){
    // click a row (anywhere but its inline buttons) → open the detail drawer
    main.querySelectorAll('#ex-list tr[data-rowopen]').forEach(tr => tr.addEventListener('click', (ev) => {
      if (ev.target.closest('button, a, input, select, label')) return;
      openDetail(Number(tr.getAttribute('data-rowopen')));
    }));
    main.querySelectorAll('#ex-list [data-edit]').forEach(b => b.addEventListener('click', () => {
      const e = state.rows.find(x => String(x.id) === b.getAttribute('data-edit'));
      state.form = { id: e.id, date: e.date || '', amount: e.amount ?? '', category: e.category, reason: e.reason || '',
        paid_by_user_id: e.paid_by_user_id != null ? e.paid_by_user_id : ('pot:' + (e.category === 'agency' ? 'agency' : 'car')), remarks: e.remarks || '' };
      state.confirmDel = null; render();
    }));
    main.querySelectorAll('#ex-list [data-del]').forEach(b => b.addEventListener('click', () => { state.confirmDel = Number(b.getAttribute('data-del')); renderList(); }));
    main.querySelectorAll('#ex-list [data-dcancel]').forEach(b => b.addEventListener('click', () => { state.confirmDel = null; renderList(); }));
    main.querySelectorAll('#ex-list [data-dok]').forEach(b => b.addEventListener('click', () => doDelete(Number(b.getAttribute('data-dok')), b)));
  }

  function doSave(){
    const o = readForm(), err = main.querySelector('#ex-ferr'); err.textContent = '';
    if (!o.date) { err.textContent = 'Pick a date.'; return; }
    if (num(o.amount) == null || num(o.amount) <= 0) { err.textContent = 'Enter an amount greater than zero.'; return; }
    if (!Number.isInteger(num(o.amount))) { err.textContent = 'Enter a whole rupee amount — no decimals.'; return; }
    if (!o.paid_by_user_id) { err.textContent = 'Pick who paid — a partner, or a pot.'; return; }
    const potPaid = o.paid_by_user_id === 'pot:car' || o.paid_by_user_id === 'pot:agency';
    // a pot-paid expense always reduces the pot it was paid from (pot ↔ category locked)
    const category = potPaid ? (o.paid_by_user_id === 'pot:agency' ? 'agency' : 'car') : (o.category === 'agency' ? 'agency' : 'car');
    const payload = { date: o.date, amount: num(o.amount), category,
      reason: o.reason || null, paid_by_user_id: potPaid ? null : Number(o.paid_by_user_id), remarks: (o.remarks || '').trim() || null };
    const id = state.form.id, btn = main.querySelector('#ex-save');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    (id ? patch('expenses/' + id, payload) : post('expenses', payload))
      .then(() => { state.form = null; load(); })
      .catch(e => { err.textContent = (e && e.data && (e.data.detail || e.data.error)) || e.message || 'Could not save';
        if (btn) { btn.disabled = false; btn.textContent = id ? 'Save' : 'Add expense'; } });
  }
  function doDelete(id, btn){
    if (btn) { btn.disabled = true; btn.textContent = 'Deleting…'; }
    del('expenses/' + id).then(() => { state.confirmDel = null; state.detail = null; load(); }).catch(() => { state.confirmDel = null; state.detail = null; load(); });
  }

  load();
}
