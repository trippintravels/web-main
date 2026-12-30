// Enquiries screen — the public site's enquiry form lands here (persisted by the
// notifier Worker). The submitted fields are READ-ONLY; the team only triages:
// pick a status and add a free-text note. Saved via PATCH /admin/enquiries/:id
// (Worker writable = status, note only). No create/delete, no conversion flow.
import { get, patch } from '@/api/client.js';
import { formModal, syncFormModal } from '@/components/formmodal.js';
import { I, svg } from '@/components/icons.js';
import { launchWhatsApp, canWhatsApp } from '@/components/whatsapp.js';
import { enquiryTemplate } from '@/lib/whatsapp.js';
import { paginate, wirePagination } from '@/components/pagination.js';

const esc = (s) => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
// WhatsApp reach-out for a public enquiry (phone may be international — waNumber handles it).
function waOpen(e){
  launchWhatsApp({
    phone: e.phone,
    text: enquiryTemplate(e),
    audit: { entity: 'enquiry', entity_id: e.id, entity_label: e.display_id || null, to: e.name || '' }
  });
}
// Always shown; DISABLED (greyed) when the enquiry has no phone — identical affordance everywhere.
const waIconBtn = (id, ok) => '<button class="tt-abtn soft tt-wa-btn" data-wa="' + id + '"' + (ok ? '' : ' disabled') +
  ' title="' + (ok ? 'Message on WhatsApp' : 'No phone number to message on WhatsApp') + '" aria-label="Message on WhatsApp">' + svg(I.whatsapp, 'tt-wa-ic') + '</button> ';

const STATUSES = ['new', 'contacted', 'converted', 'closed', 'spam'];
const STATUS_LABEL = { new:'New', contacted:'Contacted', converted:'Converted', closed:'Closed', spam:'Spam' };
const isStatus = (s) => STATUSES.indexOf(s) !== -1;
const normStatus = (s) => isStatus(s) ? s : 'new';
// reuse existing .tt-badge variants; 'contacted' gets an inline sky tint (no new class)
const STATUS_BADGE = { new:'wait', contacted:'sky', converted:'ok', closed:'done', spam:'due' };
const statusPill = (s) => {
  const key = normStatus(s);
  if (STATUS_BADGE[key] === 'sky')
    return '<span class="tt-badge" style="background:var(--tt-sky-tint);color:var(--tt-terra-2)">' + STATUS_LABEL[key] + '</span>';
  return '<span class="tt-badge ' + STATUS_BADGE[key] + '">' + STATUS_LABEL[key] + '</span>';
};

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
// created_at is "YYYY-MM-DD HH:MM:SS" (UTC, as stored) — show it plainly, no TZ math
function fmtWhen(s){
  if (!s) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s);
  if (!m) return esc(s);
  return Number(m[3]) + ' ' + (MONTHS[Number(m[2]) - 1] || '') + ' ' + m[1] + ' · ' + m[4] + ':' + m[5];
}

export function renderEnquiries(main){
  const state = { rows: null, err: null, filters: { status:'' }, form: null, page: 1, pageSize: 10 };
  const pagerCbs = { onPage: (n) => { state.page = n; renderList(); }, onPageSize: (n) => { state.pageSize = n; state.page = 1; renderList(); } };

  function load(){
    state.rows = null; state.err = null; render();
    get('enquiries')
      .then(r => { state.rows = r.data; render(); })
      .catch(e => { state.err = e.message || 'Could not load enquiries'; render(); });
  }

  const opt = (v, label, sel) => '<option value="' + esc(v) + '"' + (String(sel) === String(v) ? ' selected' : '') + '>' + esc(label) + '</option>';

  // ---------- status pills (the filter) ----------
  const pillCount = (st) => (state.rows || []).reduce((n, e) => n + (normStatus(e.status) === st ? 1 : 0), 0);
  function pillsBar(){
    const cur = state.filters.status;
    const total = (state.rows || []).length;
    const pill = (val, label, cls) => {
      const n = val === '' ? total : pillCount(val);
      return '<button class="enq-pill ' + cls + (cur === val ? ' on' : '') + '" data-pill="' + esc(val) + '">' +
        esc(label) + '<span class="c">' + n + '</span></button>';
    };
    return '<div class="enq-pills">' +
      pill('', 'All', 's-all') +
      STATUSES.map(s => pill(s, STATUS_LABEL[s], 's-' + s)).join('') +
      '</div>';
  }
  function matches(e){
    const f = state.filters;
    if (f.status && normStatus(e.status) !== f.status) return false;
    return true;
  }

  // ---------- list ----------
  function contactLine(e){
    const bits = [];
    if (e.phone) bits.push(esc(e.phone));
    if (e.email) bits.push(esc(e.email));
    return bits.join(' · ');
  }
  function rowHtml(e){
    const status = normStatus(e.status);
    const where = [e.intent, e.destination].filter(Boolean).map(esc).join(' · ');
    const emailPill = e.email_sent ? '' : ' <span class="tt-badge due" title="The notification email did not go out">email failed</span>';
    const contact = contactLine(e);
    return '<tr data-rowopen="' + e.id + '" class="tt-row-click">' +
      '<td>' +
        '<div class="tt-who">' + esc(e.name || 'Someone') +
          ' <span class="tt-type travel">' + esc(e.display_id) + '</span> ' + statusPill(status) + emailPill + '</div>' +
        (contact ? '<div class="tt-cellsub">' + contact + '</div>' : '') +
      '</td>' +
      '<td>' +
        (where ? '<div>' + where + '</div>' : '<span class="tt-sub">—</span>') +
        (e.message ? '<div class="tt-cellsub" title="' + esc(e.message) + '">“' + esc(e.message) + '”</div>' : '') +
      '</td>' +
      '<td class="tt-tdates">' + (fmtWhen(e.created_at) || '—') +
        (e.country ? '<div class="tt-cellsub">' + esc(e.country) + '</div>' : '') + '</td>' +
      '<td class="tt-tact">' +
        (e.note ? '<span class="tt-sub" title="' + esc(e.note) + '" style="margin-right:8px;">noted</span>' : '') +
        waIconBtn(e.id, canWhatsApp(e.phone)) +
        '<button class="tt-abtn soft" data-edit="' + e.id + '">Update</button></td>' +
    '</tr>';
  }
  // ---------- triage drawer (status + note; the submitted fields stay read-only) ----------
  function enquiryForm(e){
    const status = normStatus(e.status);
    const where = [e.intent, e.destination].filter(Boolean).map(esc).join(' · ');
    const contact = contactLine(e);
    const meta = [fmtWhen(e.created_at), e.country].filter(Boolean).map(esc).join(' · ');
    const dl = (label, val) => val ? '<div style="display:flex;gap:10px;margin-bottom:7px;"><span class="tt-asub" style="min-width:74px;flex:none;">' + label + '</span><span>' + val + '</span></div>' : '';
    const body =
      '<div style="margin-bottom:14px;">' +
        dl('Contact', contact) + dl('Interest', where) + dl('Received', meta) + dl('Source', e.source_url ? esc(e.source_url) : '') +
      '</div>' +
      (e.message ? '<div class="tt-fm-lead" style="white-space:pre-wrap;">“' + esc(e.message) + '”</div>' : '') +
      '<div class="tt-fgrid">' +
        '<label class="tt-field"><span>Status</span><select data-f="status">' + STATUSES.map(s => opt(s, STATUS_LABEL[s], status)).join('') + '</select></label>' +
        '<label class="tt-field"><span>Note</span><input type="text" data-f="note" value="' + esc(e.note || '') + '" placeholder="follow-up note (optional)"></label>' +
      '</div>';
    const footer =
      '<div class="tt-ferr" id="enq-ferr"></div>' +
      '<button type="button" class="tt-btn ghost" id="enq-wa"' + (canWhatsApp(e.phone) ? '' : ' disabled title="No phone number to message on WhatsApp"') + '>' + svg(I.whatsapp, 'tt-wa-ic') + ' WhatsApp</button>' +
      '<button class="tt-btn ghost" id="enq-cancel">Cancel</button>' +
      '<button class="tt-btn prim" id="enq-save">Save</button>';
    return formModal({ title: 'Enquiry ' + esc(e.display_id), body, footer });
  }
  function renderList(){
    const list = main.querySelector('#enq-list'); if (!list) return;
    const rows = (state.rows || []).filter(matches);
    const { slice, html } = paginate(rows, state);
    list.innerHTML = rows.length ? slice.map(rowHtml).join('') : '<tr><td colspan="4"><div class="tt-empty">No enquiries with this status.</div></td></tr>';
    const foot = main.querySelector('#enq-foot'); if (foot){ foot.innerHTML = html; wirePagination(foot, pagerCbs); }
    wireRows();
  }

  // ---------- render ----------
  function render(){
    let h = '<div class="tt-head"><div><h1 class="tt-h1">Enquiries</h1>' +
      '<div class="tt-lede">Everything that comes through the site’s enquiry form. Read-only details; set a status and leave a note as you follow up.</div></div></div>';
    if (state.form) h += enquiryForm(state.form);
    if (state.err) h += '<div class="tt-card"><div class="tt-empty" style="color:var(--tt-bad)">' + esc(state.err) + '</div></div>';
    else if (!state.rows) h += '<div class="tt-card"><div class="tt-empty">Loading…</div></div>';
    else if (!state.rows.length) h += '<div class="tt-card"><div class="tt-empty">No enquiries yet.</div></div>';
    else h += pillsBar() + '<div class="tt-card tt-card-flush"><div class="tt-scrollx"><table class="tt-t">' +
      '<thead><tr><th>Enquiry</th><th>Interest</th><th>Received</th><th></th></tr></thead>' +
      '<tbody id="enq-list"></tbody></table></div></div><div class="tt-foot" id="enq-foot"></div>';
    main.innerHTML = h;
    wireChrome();
    if (state.rows && state.rows.length && !state.err) renderList();
  }

  // ---------- wiring ----------
  function wireChrome(){
    main.querySelectorAll('[data-pill]').forEach(btn => btn.addEventListener('click', () => {
      const v = btn.getAttribute('data-pill');
      state.filters.status = (state.filters.status === v) ? '' : v;  // click the active pill to clear
      state.page = 1;
      render();
    }));
    const cancel = main.querySelector('#enq-cancel'); if (cancel) cancel.addEventListener('click', () => { state.form = null; render(); });
    const save = main.querySelector('#enq-save'); if (save) save.addEventListener('click', doSave);
    const dw = main.querySelector('#enq-wa'); if (dw && state.form) dw.addEventListener('click', () => waOpen(state.form));
    syncFormModal(main, { onClose: () => { state.form = null; render(); } });
  }
  function wireRows(){
    const open = (id) => { const e = (state.rows || []).find(x => String(x.id) === String(id)); if (e) { state.form = e; render(); } };
    // click a row (anywhere but the Update button) → open the same triage drawer
    main.querySelectorAll('#enq-list tr[data-rowopen]').forEach(tr => tr.addEventListener('click', (ev) => {
      if (ev.target.closest('button, a, input, select, label')) return;
      open(tr.getAttribute('data-rowopen'));
    }));
    main.querySelectorAll('#enq-list [data-edit]').forEach(btn => btn.addEventListener('click', () => open(btn.getAttribute('data-edit'))));
    main.querySelectorAll('#enq-list [data-wa]').forEach(btn => btn.addEventListener('click', () => { const e = (state.rows || []).find(x => String(x.id) === btn.getAttribute('data-wa')); if (e) waOpen(e); }));
  }
  function doSave(){
    const o = {}; main.querySelectorAll('[data-f]').forEach(i => o[i.getAttribute('data-f')] = i.value);
    const id = state.form.id, err = main.querySelector('#enq-ferr'); if (err) err.textContent = '';
    const status = normStatus(o.status), note = (o.note || '').trim();
    const btn = main.querySelector('#enq-save'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    patch('enquiries/' + id, { status, note: note || null })
      .then(r => {
        const row = (state.rows || []).find(x => x.id === id);
        if (row) { row.status = (r.data && r.data.status) || status; row.note = (r.data && r.data.note) || (note || null); }
        state.form = null; render();
      })
      .catch(e => {
        if (err) err.textContent = (e && e.data && (e.data.detail || e.data.error)) || e.message || 'Could not save';
        if (btn) { btn.disabled = false; btn.textContent = 'Save'; }
      });
  }

  load();
}
