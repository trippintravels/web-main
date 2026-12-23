// Settlements screen — per month, per partner. Pure math lives in settlelib.js
// (cash basis, collection-month, two pots, reimbursements, cancellation reversals,
// rotating residual). This screen picks a month, shows the pot totals + per-partner
// breakdown + blockers + staleness, and settles/un-settles the whole month atomically.
//
// Before a month can be settled the operator must DOWNLOAD the detailed breakdown
// PDF (settlepdf.js) — the Settle/Re-settle buttons stay disabled until a breakdown
// matching the current figures has been downloaded. The gate re-arms whenever the
// month changes or any figure moves (see sigOf). The signed-in partner is recorded
// as settled_by. Downloading the breakdown is always available, incl. past/settled
// months.
import { get, post, del } from '@/api/client.js';
import { I, svg } from '@/components/icons.js';
import { computeSettlement } from '@/lib/settlelib.js';
import { downloadSettlementPdf } from '@/pdf/settlepdf.js';
import { currentUserLabel } from '@/app/session.js';

const esc = (s) => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const money = (n) => (n < 0 ? '−₹' : '₹') + Math.abs(Math.round(n || 0)).toLocaleString('en-IN');
const thisMonth = () => new Date().toISOString().slice(0, 7);
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const monthLabel = (ym) => { const [y, m] = ym.split('-'); return MONTHS[Number(m) - 1] + ' ' + y; };
const shiftMonth = (ym, delta) => { let [y, m] = ym.split('-').map(Number); m += delta; while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; } return y + '-' + String(m).padStart(2, '0'); };
const CHEV_L = '<path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
const CHEV_R = '<path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
const DL_ICON = '<path d="M12 3v10m0 0l-4-4m4 4l4-4M5 16v3a2 2 0 002 2h10a2 2 0 002-2v-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';

export function renderSettlements(main){
  const state = { data: null, err: null, month: thisMonth(), busy: false, confirm: null,
                  downloadedSig: null, pdfBusy: false, pdfErr: null };

  function load(){
    state.data = null; state.err = null; render();
    Promise.all(['travel-bookings','car-bookings','payments','expenses','split-config','users','settlements'].map(get))
      .then(([t, c, p, e, sc, u, st]) => {
        state.data = { travel: t.data, car: c.data, payments: p.data, expenses: e.data, versions: sc.data, users: u.data, settlements: st.data };
        render();
      })
      .catch(er => { state.err = er.message || 'Could not load'; render(); });
  }

  const monthSettlements = () => (state.data.settlements || []).filter(s => s.period_month === state.month);

  // A fingerprint of exactly what would be settled right now. The breakdown-download
  // gate is keyed on this: switch months or move any figure and the operator must
  // re-download before Settle/Re-settle re-enables.
  function sigOf(r){
    return state.month + '|' + r.partners.map(p => p.user_id + ':' + p.travel + ':' + p.car + ':' + p.reimburse + ':' + p.total).join(',')
      + '|t' + r.pools.travelNet + '-' + r.pools.travelExp + '|c' + r.pools.carNet + '-' + r.pools.carExp + '|r' + r.pools.reimburse
      + '|bi' + r.pools.balanceInTravel + ',' + r.pools.balanceInCar + '|bo' + r.pools.balanceOutTravel + ',' + r.pools.balanceOutCar
      + '|df' + r.pools.reimburseDeferredTravel + ',' + r.pools.reimburseDeferredCar;
  }

  // months that have any activity, filled from the earliest up to the current month (newest first)
  function monthsList(){
    const d = state.data, set = new Set([thisMonth(), state.month]);
    const add = (s) => { const m = s && String(s).slice(0, 7); if (m && /^\d{4}-\d{2}$/.test(m)) set.add(m); };
    (d.travel || []).forEach(b => { add(b.start_date); add(b.end_date); });
    (d.car || []).forEach(c => { add(c.start_date); add(c.end_date); });
    (d.payments || []).forEach(p => add(p.received_on));
    (d.expenses || []).forEach(e => add(e.date));
    (d.settlements || []).forEach(s => add(s.period_month));
    const sorted = [...set].sort(); let cur = sorted[0]; const end = sorted[sorted.length - 1]; const out = [];
    while (cur <= end && out.length < 360) { out.push(cur); cur = shiftMonth(cur, 1); }
    return out.reverse();   // newest first; extends into the future up to the last booking month
  }
  const lastMonth = () => { const l = monthsList(); return l[0] || thisMonth(); };

  // Chronological lock: months must be settled oldest-first. Returns the earlier
  // months (< `month`) that have settle-able activity but no settlement rows yet —
  // these block settling a later month. Months with only blockers (nothing
  // recognizable) don't count; already-settled months (even stale) don't either.
  function earlierUnsettled(month){
    const settledMonths = new Set((state.data.settlements || []).map(s => s.period_month));
    const out = [];
    for (const m of monthsList()){
      if (m >= month || settledMonths.has(m)) continue;
      const rr = computeSettlement(state.data, m);
      if (rr.detail.some(d => d.btype !== 'carry') || rr.partners.some(p => p.total !== 0)) out.push(m);
    }
    return out.sort();   // earliest first
  }

  // ---------- render ----------
  const nameOfU = (uid) => { const u = (state.data.users || []).find(x => x.id === Number(uid)); return u ? u.name : ('#' + uid); };
  // "A ₹4,000 (car) · B ₹1,000 (car)" — partner-paid expenses still owed, grouped by payer+pot
  function deferredList(p){
    const g = {};
    (p.pendingClaimsTravel || []).forEach(c => { const k = c.payer + '|travel'; g[k] = (g[k] || 0) + c.amount; });
    (p.pendingClaimsCar || []).forEach(c => { const k = c.payer + '|car'; g[k] = (g[k] || 0) + c.amount; });
    return Object.keys(g).map(k => { const [u, pot] = k.split('|'); return esc(nameOfU(u)) + ' ' + money(g[k]) + ' (' + pot + ')'; }).join(' · ');
  }
  function potsCard(r){
    const p = r.pools;
    const nextL = monthLabel(shiftMonth(state.month, 1));
    // the pot headline is what's actually DISTRIBUTED this month; a pot pays ₹0 when it's in
    // loss OR when it's reserving its balance to repay a partner's cost. Sub-line shows how
    // the pay-out was reached: net − pot-paid expenses ± any balance carried in.
    const total = p.travelDist + p.carDist + p.reimburse;
    const item = (k, v, sub, style) => '<div' + (style ? ' style="' + style + '"' : '') + '><span class="tt-cbsum-k">' + k + '</span><span class="tt-cbsum-v">' + v + '</span>' + (sub ? '<span class="tt-asub" style="display:block;">' + sub + '</span>' : '') + '</div>';
    const potSub = (net, potExp, balIn) => 'net ' + money(net)
      + (potExp > 0 ? ' − pot exp ' + money(potExp) : '')
      + (balIn < 0 ? ' − carried-in loss ' + money(-balIn) : balIn > 0 ? ' + reserved-in ' + money(balIn) : '');
    let h = item('Travel pot', money(p.travelDist), potSub(p.travelNet, p.travelPotExp, p.balanceInTravel)) +
            item('Car pot', money(p.carDist), potSub(p.carNet, p.carPotExp, p.balanceInCar)) +
            item('Reimbursements', money(p.reimburse), p.reimburse > 0 ? 'paid to partners who fronted costs' : null);
    // deferred partner reimbursements — owed, but the pot can't cover them in full yet
    const def = (p.reimburseDeferredTravel || 0) + (p.reimburseDeferredCar || 0);
    if (def > 0) {
      const reserved = (p.reservedTravel || 0) + (p.reservedCar || 0);
      const sub = 'owed to ' + deferredList(p) + (reserved > 0 ? ' · ' + money(reserved) + ' held in pot toward it' : '') + ' · paid once a pot can cover a claim in full';
      h += item('Reimbursement owed (deferred)', money(def), sub, 'color:var(--tt-amber);');
    }
    const coT = p.carryOutTravel || 0, coC = p.carryOutCar || 0;
    if (coT < 0 || coC < 0) {
      const parts = []; if (coT < 0) parts.push('travel ' + money(coT)); if (coC < 0) parts.push('car ' + money(coC));
      h += item('Carried to ' + nextL, money(coT + coC), parts.join(' · '), 'color:var(--tt-amber);');
    }
    h += item('Month total', money(total), 'paid out this month');
    return '<div class="tt-cbsum" style="flex-wrap:wrap;">' + h + '</div>';
  }
  function blockersCard(r){
    if (!r.blockers.length) return '';
    const li = (b) => '<li><b>' + esc(b.ref) + '</b> — ' + esc(b.reason) + '</li>';
    const liFrom = (b) => '<li><b>' + esc(b.ref) + '</b> — ' + esc(b.reason) + ' · <span style="color:var(--tt-muted);">since ' + esc(monthLabel(b.sinceMonth)) + '</span></li>';
    const nv = r.blockers.filter(b => b.kind === 'no-version');
    const thisMo = r.blockers.filter(b => b.kind !== 'no-version' && (!b.sinceMonth || b.sinceMonth >= state.month));
    const carried = r.blockers.filter(b => b.kind !== 'no-version' && b.sinceMonth && b.sinceMonth < state.month);
    const grp = (title, items, fmt) => items.length
      ? '<div class="tt-asub" style="font-weight:600;margin-top:8px;">' + title + ' (' + items.length + ')</div><ul class="tt-delpanel-list">' + items.map(fmt).join('') + '</ul>' : '';
    const body = grp('Arose this month', thisMo, li) + grp('Carried over — still unpaid from earlier months', carried, liFrom) + grp('Missing split configuration', nv, li);
    return '<div class="tt-sbblock"><div class="tt-delpanel-hd" style="color:var(--tt-amber);">Not settled this month (' + r.blockers.length + ')</div>' +
      '<div class="tt-asub">These trips have ended but aren’t recognizable yet — they’ll settle in whatever month they become fully paid / finalized. Nothing is lost.</div>' +
      body + '</div>';
  }
  function partnerTable(r){
    if (!r.partners.length) return '<div class="tt-card"><div class="tt-empty">Nothing to settle in ' + esc(state.month) + '.</div></div>';
    const rows = r.partners.map(p => {
      const status = p.settled
        ? (p.stale ? '<span class="tt-badge due" title="Changed by ' + money(p.delta) + ' since it was settled — re-settle to update">Needs update</span>' : '<span class="tt-badge ok">Settled</span>')
        : '<span class="tt-badge wait">Unsettled</span>';
      return '<tr><td>' + esc(p.name) + '</td>' +
        '<td class="tt-ref tt-tnum">' + money(p.travel) + '</td>' +
        '<td class="tt-ref tt-tnum">' + money(p.car) + '</td>' +
        '<td class="tt-ref tt-tnum">' + money(p.reimburse) + '</td>' +
        '<td class="tt-ref tt-tnum"><b>' + money(p.total) + '</b></td>' +
        '<td>' + status + '</td></tr>';
    }).join('');
    return '<div class="tt-card tt-card-flush"><div class="tt-scrollx"><table class="tt-t">' +
      '<thead><tr><th>Partner</th><th>Travel</th><th>Car</th><th>Reimburse</th><th>Total</th><th>Status</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table></div></div>';
  }
  function actions(r){
    const settledRows = monthSettlements();
    const anySettled = settledRows.length > 0;
    const anyStale = r.partners.some(p => p.stale);
    // all partners always list now (even ₹0), so gauge "settle-able" by real activity
    // carry-forward entries alone (a pure pass-through month, ₹0 to everyone) don't make
    // a month settle-able — only real recognized activity or a non-zero payout does.
    const hasWork = r.detail.some(d => d.btype !== 'carry') || r.partners.some(p => p.total !== 0);
    const canDownload = r.partners.length || r.blockers.length || r.detail.length;
    const armed = state.downloadedSig === sigOf(r);   // breakdown downloaded for the current figures
    // settle-in-order lock: any EARLIER unsettled month (with real work) blocks this one
    const pending = (!anySettled && hasWork) ? earlierUnsettled(state.month) : [];
    const orderBlocked = pending.length > 0;
    if (state.confirm) {
      const label = state.confirm === 'settle' ? 'Settle ' + state.month + ' for all partners?'
                  : state.confirm === 'resettle' ? 'Re-settle ' + state.month + '? Replaces the existing snapshot.'
                  : 'Un-settle ' + state.month + '? Removes all its settlement records.';
      return '<div class="tt-delpanel"><div class="tt-asub">' + esc(label) + '</div>' +
        '<div class="tt-factions" style="justify-content:flex-start;"><button class="tt-abtn soft" id="sb-cxcancel">Cancel</button>' +
        '<button class="tt-abtn ' + (state.confirm === 'unsettle' ? 'danger' : '') + '" id="sb-cxok">' + (state.busy ? 'Working…' : 'Confirm') + '</button></div></div>';
    }
    let btns = '';
    if (canDownload) btns += '<button class="tt-btn ghost" id="sb-download"' + (state.pdfBusy ? ' disabled' : '') + '>' + svg(DL_ICON) + (state.pdfBusy ? 'Preparing…' : 'Download detailed breakdown') + '</button>';
    const gate = armed ? '' : ' disabled';
    const gateTip = armed ? '' : ' title="Download the detailed breakdown first to enable settling"';
    if (!anySettled && hasWork) {
      const g = (armed && !orderBlocked) ? '' : ' disabled';
      const tip = orderBlocked ? ' title="Settle ' + esc(monthLabel(pending[0])) + ' first — earlier months must be settled before this one"' : gateTip;
      btns += '<button class="tt-btn prim" id="sb-settle"' + g + tip + '>' + svg(I.check) + 'Settle month</button>';
    }
    if (anySettled && anyStale) btns += '<button class="tt-btn prim" id="sb-resettle"' + gate + gateTip + '>' + svg(I.check) + 'Re-settle month</button>';
    if (anySettled) btns += '<button class="tt-btn ghost" id="sb-unsettle">Un-settle month</button>';
    const by = anySettled ? (settledRows.find(s => s.settled_by) || {}).settled_by : null;
    const when = anySettled && settledRows[0].settled_at
      ? '<span class="tt-asub">Settled ' + esc(String(settledRows[0].settled_at).slice(0, 10)) + (by ? ' by ' + esc(by) : '') + '</span>' : '';
    const orderHint = orderBlocked
      ? '<span class="tt-asub" style="color:var(--tt-amber)">Settle <span id="sb-gotoblock" data-goto="' + esc(pending[0]) + '" style="color:var(--tt-terra);cursor:pointer;text-decoration:underline;">' + esc(monthLabel(pending[0])) + '</span> first — months must be settled in order' + (pending.length > 1 ? ' · ' + pending.length + ' earlier months pending' : '') + '.</span>'
      : '';
    const hint = (!orderBlocked && !armed && (hasWork && !anySettled || anySettled && anyStale))
      ? '<span class="tt-asub">Download the breakdown to enable settling.</span>' : '';
    const perr = state.pdfErr ? '<span class="tt-asub" style="color:var(--tt-bad)">' + esc(state.pdfErr) + '</span>' : '';
    return (btns || hint || orderHint || perr) ? '<div class="tt-factions" style="justify-content:flex-start;align-items:center;gap:12px;flex-wrap:wrap;">' + btns + when + hint + orderHint + perr + '</div>' : '';
  }

  function render(){
    const monthCtl = state.data
      ? '<div class="tt-monthpick">' +
          '<button class="tt-iconbtn" id="sb-prev" aria-label="Previous month">' + svg(CHEV_L) + '</button>' +
          '<select id="sb-month">' + monthsList().map(m => '<option value="' + m + '"' + (m === state.month ? ' selected' : '') + '>' + esc(monthLabel(m)) + '</option>').join('') + '</select>' +
          '<button class="tt-iconbtn" id="sb-next" aria-label="Next month"' + (state.month >= lastMonth() ? ' disabled' : '') + '>' + svg(CHEV_R) + '</button>' +
        '</div>'
      : '';
    let h = '<div class="tt-head"><div><h1 class="tt-h1">Settlements</h1>' +
      '<div class="tt-lede">Per month, per partner. A booking settles the month it’s fully paid; the two pots split equally among their partners.</div></div>' +
      '<div class="tt-actions">' + monthCtl + '</div></div>';
    if (state.err) h += '<div class="tt-card"><div class="tt-empty" style="color:var(--tt-bad)">' + esc(state.err) + '</div></div>';
    else if (!state.data) h += '<div class="tt-card"><div class="tt-empty">Loading…</div></div>';
    else {
      const r = computeSettlement(state.data, state.month);
      // even vertical rhythm between the stacked bars (scoped flex gap, not per-block margins)
      h += '<div class="sb-stack">' + potsCard(r) + blockersCard(r) + partnerTable(r) + actions(r) + '</div>';
    }
    main.innerHTML = h;
    wire();
  }

  function wire(){
    const q = (s) => main.querySelector(s);
    const m = q('#sb-month'); if (m) m.addEventListener('change', () => { state.month = m.value || thisMonth(); state.confirm = null; state.pdfErr = null; render(); });
    const pv = q('#sb-prev'); if (pv) pv.addEventListener('click', () => { state.month = shiftMonth(state.month, -1); state.confirm = null; state.pdfErr = null; render(); });
    const nx = q('#sb-next'); if (nx) nx.addEventListener('click', () => { if (state.month < lastMonth()) { state.month = shiftMonth(state.month, 1); state.confirm = null; state.pdfErr = null; render(); } });
    const dl = q('#sb-download'); if (dl) dl.addEventListener('click', doDownload);
    const s = q('#sb-settle'); if (s) s.addEventListener('click', () => { state.confirm = 'settle'; render(); });
    const gb = q('#sb-gotoblock'); if (gb) gb.addEventListener('click', () => { const m = gb.getAttribute('data-goto'); if (m){ state.month = m; state.confirm = null; state.pdfErr = null; render(); } });
    const rs = q('#sb-resettle'); if (rs) rs.addEventListener('click', () => { state.confirm = 'resettle'; render(); });
    const us = q('#sb-unsettle'); if (us) us.addEventListener('click', () => { state.confirm = 'unsettle'; render(); });
    const cc = q('#sb-cxcancel'); if (cc) cc.addEventListener('click', () => { state.confirm = null; render(); });
    const ok = q('#sb-cxok'); if (ok) ok.addEventListener('click', doConfirm);
  }

  async function doDownload(){
    if (state.pdfBusy || !state.data) return;
    state.pdfBusy = true; state.pdfErr = null; render();
    try {
      const r = computeSettlement(state.data, state.month);
      await downloadSettlementPdf(state.data, state.month, { settledRows: monthSettlements() });
      state.downloadedSig = sigOf(r);   // arms Settle/Re-settle for exactly these figures
    } catch (e) {
      state.pdfErr = (e && e.message) || 'Could not generate the breakdown PDF';
    }
    state.pdfBusy = false; render();
  }

  async function doConfirm(){
    if (state.busy) return;
    const action = state.confirm, month = state.month;
    // guard: never settle a month ahead of an earlier unsettled one (the button is
    // already disabled for this, but re-check in case state moved under us)
    if (action === 'settle') { const pend = earlierUnsettled(month);
      if (pend.length) { state.confirm = null; state.err = 'Settle ' + monthLabel(pend[0]) + ' first — earlier months must be settled before this one.'; render(); return; } }
    state.busy = true; render();
    try {
      const existing = monthSettlements();
      if (action === 'unsettle' || action === 'resettle') {
        for (const s of existing) await del('settlements/' + s.id);
      }
      if (action === 'settle' || action === 'resettle') {
        const r = computeSettlement(state.data, month);
        const todo = action === 'settle' ? r.partners.filter(p => !p.settled) : r.partners;
        const by = currentUserLabel('Administrator');
        for (const p of todo) await post('settlements', {
          user_id: p.user_id, period_month: month, amount_snapshot: p.total,
          breakdown_json: { travel: p.travel, car: p.car, reimbursements: p.reimburse },
          settled_by: by,
        });
      }
    } catch (e) {
      state.err = (e && e.data && (e.data.detail || e.data.error)) || e.message || 'Settlement failed';
    }
    state.busy = false; state.confirm = null; load();
  }

  load();
}
