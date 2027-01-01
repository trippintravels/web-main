// Audit log — a read-only, newest-first feed of every mutating action across the
// admin (logins, creates, edits, deletes, payments, settlements, uploads). The Worker
// writes the rows (see migrations/0011); this screen only reads them. Reached from the
// top-bar account menu (above Logout), not the sidebar. Open to every partner.
//
// Filtering + pagination are SERVER-SIDE: the Worker is indexed and the table can grow to
// years of rows, so we never load-all. It uses a numbered pager (page/offset + a total
// count from the Worker) via the shared components/pagination.js. The filter bar is
// rendered once and preserved; only the <tbody> + footer repaint on a fetch, so the Search
// box keeps focus while typing. A seq guard drops out-of-order responses.
import { get } from '@/api/client.js';
import { formModal, syncFormModal } from '@/components/formmodal.js';
import { renderPagination, wirePagination } from '@/components/pagination.js';
import {
  fmtWhen, actionBadge, entityLabel, actorLabel, fmtVal, parseChanges, parseMeta, ACTIONS, ENTITIES,
} from '@/lib/auditfmt.js';

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderAuditLogs(main) {
  const state = { rows: null, total: 0, page: 1, pageSize: 10, pageCount: 1, err: null, seq: 0, detail: null, filters: { action: '', entity: '', q: '', from: '', to: '' } };

  function qs() {
    const f = state.filters, p = new URLSearchParams();
    p.set('page', String(state.page));
    p.set('limit', String(state.pageSize));
    if (f.action) p.set('action', f.action);
    if (f.entity) p.set('entity', f.entity);
    if (f.q) p.set('q', f.q);
    if (f.from) p.set('from', f.from);
    if (f.to) p.set('to', f.to);
    return p.toString();
  }

  // Reset to the first page (filters/page-size changed — the row set is different now).
  function reload() { state.page = 1; load(); }

  // list-only (never rebuilds the filter bar, so Search keeps focus). The Worker clamps
  // `page` to the live page count, so state.page is re-synced from the response.
  function load() {
    state.rows = null; state.err = null; renderList();
    const token = ++state.seq;
    get('audit-logs?' + qs())
      .then((r) => {
        if (token !== state.seq) return;            // a newer request superseded this one
        state.rows = r.data || [];
        state.total = r.total || 0;
        state.pageCount = r.pageCount || 1;
        state.page = r.page || 1;
        renderList();
      })
      .catch((e) => {
        if (token !== state.seq) return;
        state.err = (e && e.data && (e.data.detail || e.data.error)) || e.message || 'Could not load the audit log';
        renderList();
      });
  }

  const opt = (v, label, sel) => '<option value="' + esc(v) + '"' + (String(sel) === String(v) ? ' selected' : '') + '>' + esc(label) + '</option>';

  function filterBar() {
    const f = state.filters;
    const actionOpts = opt('', 'All actions', f.action) + ACTIONS.map((a) => opt(a, actionBadge(a).label, f.action)).join('');
    const entityOpts = opt('', 'All types', f.entity) + ENTITIES.map((e) => opt(e, entityLabel(e), f.entity)).join('');
    const anyActive = Object.values(f).some(Boolean);
    // Same shell as the booking/travellers filters: a `.tt-fhdr` header + its sibling `.tt-fbar`,
    // so components/filtercollapse.js gives it the mobile collapse chevron for free.
    const items =
      '<label class="tt-field tt-fltwide"><span>Search</span><input type="text" data-flt="q" value="' + esc(f.q) + '" placeholder="who / what / summary"></label>' +
      '<label class="tt-field"><span>Action</span><select data-flt="action">' + actionOpts + '</select></label>' +
      '<label class="tt-field"><span>Type</span><select data-flt="entity">' + entityOpts + '</select></label>' +
      '<label class="tt-field"><span>From</span><input type="date" data-flt="from" value="' + esc(f.from) + '"></label>' +
      '<label class="tt-field"><span>To</span><input type="date" data-flt="to" value="' + esc(f.to) + '"></label>' +
      '<button class="tt-abtn soft tt-fmorebtn" id="au-clear"' + (anyActive ? '' : ' disabled') + '>Reset filters</button>';
    return '<div class="tt-cbfilters"><div class="tt-fhdr">Filters</div><div class="tt-fbar">' + items + '</div></div>';
  }

  function rowHtml(r) {
    const a = actionBadge(r.action);
    const who = actorLabel(r);
    const sub = r.actor_name && r.actor_email ? esc(r.actor_email) : '';
    const what = [entityLabel(r.entity), r.entity_label].filter(Boolean).map(esc).join(' ');
    return '<tr class="tt-row-click" data-rowopen="' + r.id + '">' +
      '<td class="tt-tdates">' + esc(fmtWhen(r.created_at)) + '</td>' +
      '<td><div class="tt-who">' + esc(who) + '</div>' + (sub ? '<div class="tt-cellsub">' + sub + '</div>' : '') + '</td>' +
      '<td><span class="tt-badge ' + a.badge + '">' + esc(a.label) + '</span></td>' +
      '<td>' + (what ? '<div>' + what + '</div>' : '<span class="tt-sub">—</span>') + '</td>' +
      '<td><div class="au-sum" title="' + esc(r.summary || '') + '">' + esc(r.summary || '—') + '</div></td>' +
      '</tr>';
  }

  function detailDrawer(r) {
    const a = actionBadge(r.action);
    const who = r.actor_name ? esc(r.actor_name) + (r.actor_email ? ' · ' + esc(r.actor_email) : '') : esc(actorLabel(r));
    const what = [entityLabel(r.entity), r.entity_label].filter(Boolean).map(esc).join(' ') + (r.entity_id ? ' <span class="tt-sub">#' + r.entity_id + '</span>' : '');
    const dl = (k, v) => '<div class="tt-dl"><span class="k">' + k + '</span><span class="v' + (v ? '' : ' muted') + '">' + (v || '—') + '</span></div>';
    const changes = parseChanges(r.changes_json);
    let ch = '';
    if (changes.length) {
      ch = '<div class="au-group">What changed</div><div class="au-changes">' + changes.map((c) => {
        const val = c.diff
          ? '<span class="au-from">' + esc(fmtVal(c.from)) + '</span> <span class="au-arrow">→</span> <span class="au-to">' + esc(fmtVal(c.to)) + '</span>'
          : esc(fmtVal(c.value));
        return '<div class="au-chrow"><span class="au-k">' + esc(c.field) + '</span><span class="au-v">' + val + '</span></div>';
      }).join('') + '</div>';
    }
    const meta = parseMeta(r.meta_json) || {};
    const bits = [];
    const mp = ((meta.method || '') + ' ' + (meta.path || '')).trim();
    if (mp) bits.push(esc(mp));
    if (meta.ip) bits.push('IP ' + esc(meta.ip));
    if (meta.country) bits.push(esc(meta.country));
    const metaLine = bits.length
      ? '<div class="au-group">Request</div><div class="tt-cellsub" style="white-space:normal">' + bits.join(' · ') + (meta.user_agent ? '<div style="margin-top:4px">' + esc(meta.user_agent) + '</div>' : '') + '</div>'
      : '';
    const body =
      '<div class="tt-dtop"><span class="tt-badge ' + a.badge + '">' + esc(a.label) + '</span> <span class="tt-sub">' + esc(fmtWhen(r.created_at)) + '</span></div>' +
      '<div style="margin:12px 0">' + dl('Who', who) + dl('What', what) + dl('Summary', r.summary ? esc(r.summary) : '') + '</div>' +
      ch + metaLine;
    const footer = '<button class="tt-btn prim" id="au-close2">Close</button>';
    return formModal({ title: 'Activity', body, footer });
  }

  function renderFoot() {
    const foot = main.querySelector('#au-foot'); if (!foot) return;
    // Keep the pager up during a reload (total survives the fetch) so it doesn't flicker;
    // only hide it when a filter genuinely yields nothing, or on error.
    if (state.err || !state.total) { foot.innerHTML = ''; return; }
    foot.innerHTML = renderPagination({ page: state.page, pageCount: state.pageCount, total: state.total, pageSize: state.pageSize });
    wirePagination(foot, {
      onPage: (n) => { state.page = n; load(); },
      onPageSize: (n) => { state.pageSize = n; reload(); },
    });
  }

  function renderList() {
    const list = main.querySelector('#au-list'); if (!list) return;
    if (state.err) list.innerHTML = '<tr><td colspan="5"><div class="tt-empty" style="color:var(--tt-bad)">' + esc(state.err) + '</div></td></tr>';
    else if (state.rows === null) list.innerHTML = '<tr><td colspan="5"><div class="tt-empty">Loading…</div></td></tr>';
    else if (!state.rows.length) list.innerHTML = '<tr><td colspan="5"><div class="tt-empty">No activity matches these filters.</div></td></tr>';
    else { list.innerHTML = state.rows.map(rowHtml).join(''); wireRows(); }
    renderFoot();
  }

  function render() {
    // No page <h1> here — this screen is the "Audit logs" tab inside the Developers Console,
    // which owns the page heading. The lede stays as the tab's intro line.
    let h = '<div class="tt-lede" style="margin:0 0 16px">Developer activity logs for debugging the app and tracing errors — every action across the admin, newest first.</div>';
    if (state.detail) h += detailDrawer(state.detail);
    h += filterBar();
    h += '<div class="tt-card tt-card-flush"><div class="tt-scrollx"><table class="tt-t">' +
      '<thead><tr><th>When</th><th>Who</th><th>Action</th><th>What</th><th>Details</th></tr></thead>' +
      '<tbody id="au-list"></tbody></table></div></div>';
    h += '<div class="au-foot" id="au-foot"></div>';
    main.innerHTML = h;
    wireChrome();
    renderList();
  }

  function wireChrome() {
    let t;
    main.querySelectorAll('[data-flt]').forEach((el) => {
      const k = el.getAttribute('data-flt');
      const evName = el.tagName === 'INPUT' && el.type === 'text' ? 'input' : 'change';
      el.addEventListener(evName, () => {
        state.filters[k] = el.value || '';
        // filter changes reload the list only (no render), so toggle Reset's enabled state by hand
        const c = main.querySelector('#au-clear'); if (c) c.disabled = !Object.values(state.filters).some(Boolean);
        if (evName === 'input') { clearTimeout(t); t = setTimeout(() => reload(), 350); }
        else reload();
      });
    });
    const clr = main.querySelector('#au-clear');
    if (clr) clr.addEventListener('click', () => { state.filters = { action: '', entity: '', q: '', from: '', to: '' }; render(); reload(); });
    const c2 = main.querySelector('#au-close2');
    if (c2) c2.addEventListener('click', () => { state.detail = null; render(); });
    syncFormModal(main, { onClose: () => { state.detail = null; render(); } });
  }

  function wireRows() {
    main.querySelectorAll('#au-list tr[data-rowopen]').forEach((tr) => tr.addEventListener('click', (ev) => {
      if (ev.target.closest('button, a, input, select, label')) return;
      const r = (state.rows || []).find((x) => String(x.id) === String(tr.getAttribute('data-rowopen')));
      if (r) { state.detail = r; render(); }
    }));
  }

  render();
  load();
}
