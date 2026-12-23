// moneyflow.js — "How money flows": a plain-English explainer of the settlement
// rules, plus a minimal live simulator. Nothing here touches the API or real data:
// the simulator synthesizes a dataset (pot-level inputs) and runs it through the REAL
// settlement engine (settlelib.computeSettlement), so its figures match the Settlements
// screen exactly. State is in-memory only — it saves nothing and resets on reload.
import { computeSettlement } from '@/lib/settlelib.js';
import { I, svg } from '@/components/icons.js';

const esc = (s) => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const money = (n) => (n < 0 ? '−₹' : '₹') + Math.abs(Math.round(n || 0)).toLocaleString('en-IN');
const toInt = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n) : 0; };
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const ymOf = (i) => (2026 + Math.floor(i / 12)) + '-' + String((i % 12) + 1).padStart(2, '0');
const ymLabel = (i) => 'Month ' + (i + 1) + ' · ' + MON[i % 12] + ' ' + (2026 + Math.floor(i / 12));

// ---- Part 1: plain-English explainer ----
const EXPLAIN = [
  { t: 'Two shared pots, split equally', b: 'Every booking\u2019s profit goes into one of two pots — the <b>Travel pot</b> (trips) or the <b>Car pot</b> (car hires) — and each pot is split <b>equally</b> among its partners. Example: a trip earns \u20b98,000 profit and 4 partners share the travel pot \u2192 \u20b92,000 each.' },
  { t: 'Counted only when fully paid', b: 'A booking\u2019s profit counts <b>only once the customer has paid in full</b>, in the month the final payment lands. A trip that ends in March but is paid in April counts in <b>April</b>. Part-paid trips count nothing yet.' },
  { t: 'Travel and car stay separate', b: 'The two pots never mix. A loss in the car pot is only ever recovered from <b>future car profit</b> — never from the travel pot — because the two pots can have different partners.' },
  { t: 'Expense paid from the pot', b: 'If a cost is paid straight from a pot\u2019s shared money, that pot simply <b>shrinks</b> by the amount and nobody is paid back. Example: a \u20b93,000 car service paid from the car pot lowers each car partner\u2019s share by their equal part.' },
  { t: 'Expense a partner paid', b: 'If a partner pays a cost <b>out of their own pocket</b>, they\u2019re owed it back. They\u2019re repaid from the pot\u2019s <b>spare money</b> (its positive balance), and the cost is then shared among the pot\u2019s partners.' },
  { t: 'Full overflow \u2192 paid now', b: 'When the pot has enough spare money, the partner is <b>repaid in full that month</b> and the rest is split as profit. Example: the car pot holds \u20b913,500 and a partner is owed \u20b93,000 \u2192 they get \u20b93,000 back, the other \u20b910,500 is split.' },
  { t: 'Partial overflow \u2192 reserve &amp; wait', b: 'When the pot <b>can\u2019t cover it in full</b>, nothing is paid out yet — the pot <b>holds its spare money and keeps saving</b> until it can repay the whole amount. Owed \u20b95,000 but the pot makes only \u20b92,000 this month \u2192 it waits; \u20b92,000 more next month (\u20b94,000 saved); the month it reaches \u20b95,000 it pays in full.' },
  { t: 'Oldest expense first', b: 'If several partners are owed, the <b>oldest expense is repaid first</b>. A newer one waits its turn behind it, even if it\u2019s smaller.' },
  { t: 'A losing month carries forward', b: 'If a pot <b>loses money</b> in a month (say a big bill in a quiet month), it pays <b>\u20b90</b> and the loss rolls into the <b>same pot next month</b>, taken off that month\u2019s profit first. A loss never disappears — it keeps rolling until a profitable month clears it.' },
  { t: 'Cancellations earn nothing', b: 'A cancelled booking earns nothing. Cancelled the <b>same month</b> it was paid \u2192 it nets to <b>zero</b>. Cancelled a <b>later month</b> \u2192 the profit counted earlier is <b>reversed</b> then, so over the two months it nets to zero.' },
];

export function renderMoneyFlow(main){
  // ephemeral sandbox state — seeded with a deferral example so the flow is visible on open
  const state = {
    tCount: 4, cCount: 3,
    months: [
      { t: '8000', c: '1000', exps: [{ amt: '5000', pot: 'car', by: 'u1' }] },
      { t: '',     c: '2000', exps: [] },
      { t: '',     c: '3000', exps: [] },
    ],
  };
  const blankMonth = () => ({ t: '', c: '', exps: [] });
  const blankExp = () => ({ amt: '', pot: 'car', by: 'pot' });
  const clampCount = (v) => Math.max(1, Math.min(8, Math.round(Number(v) || 1)));
  const pmax = () => Math.max(state.tCount, state.cCount);

  // ---- synthesize a dataset the real engine understands, from the pot-level inputs ----
  function buildData(){
    const tc = state.tCount, cc = state.cCount, max = pmax();
    const users = []; for (let k = 1; k <= max; k++) users.push({ id: k, name: 'P' + k });
    const versions = [
      { stream: 'travel', effective_from: '2000-01-01', members: Array.from({ length: tc }, (_, k) => ({ user_id: k + 1 })) },
      { stream: 'car',    effective_from: '2000-01-01', members: Array.from({ length: cc }, (_, k) => ({ user_id: k + 1 })) },
    ];
    const travel = [], car = [], payments = [], expenses = [];
    let bid = 1, eid = 1;
    state.months.forEach((mo, i) => {
      const day = ymOf(i) + '-15';
      const t = toInt(mo.t), c = toInt(mo.c);
      if (t !== 0) {   // a fully-paid travel booking whose net == the typed profit
        const id = bid++;
        travel.push({ id, display_id: 'T' + id, booking_amount: t, cost_except_car: 0, car_cost: 0, commission: 0, start_date: day, end_date: day, customer_name: 'Sim' });
        if (t > 0) payments.push({ travel_booking_id: id, amount: t, received_on: day });   // t<=0 recognizes at its date
      }
      if (c !== 0) {   // a standalone car booking whose net == the typed profit
        const id = bid++;
        car.push({ id, display_id: 'C' + id, origin: 'standalone', pricing_type: 'flat', flat_fare: c, commission: 0, toll: 0, driver_cost: 0, start_date: day, end_date: day });
        if (c > 0) payments.push({ car_booking_id: id, amount: c, received_on: day });
      }
      (mo.exps || []).forEach(x => {
        const amt = toInt(x.amt); if (amt <= 0) return;
        expenses.push({ id: eid++, date: day, amount: amt, reason: 'Sim',
          category: x.pot === 'travel' ? 'agency' : 'car',
          paid_by_user_id: x.by === 'pot' ? null : Number(String(x.by).slice(1)) });
      });
    });
    return { travel, car, payments, expenses, versions, users, settlements: [] };
  }

  // ---- render ----
  const open = { how: true, sim: false };
  const CARET = '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function section(key, title, body){
    const isOpen = open[key];
    return '<div class="tt-card" style="margin-bottom:14px;">' +
      '<button type="button" data-sectoggle="' + key + '" style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:8px;background:none;border:none;cursor:pointer;font-weight:700;font-size:15px;color:inherit;text-align:left;padding:0;">' +
        '<span>' + title + '</span>' +
        '<span data-caret="' + key + '" style="display:inline-flex;color:var(--tt-muted);transition:transform .15s;transform:rotate(' + (isOpen ? '180deg' : '0deg') + ');">' + CARET + '</span>' +
      '</button>' +
      '<div data-secbody="' + key + '" style="margin-top:14px;' + (isOpen ? '' : 'display:none;') + '">' + body + '</div>' +
      '</div>';
  }
  function setSection(key, isOpen){
    open[key] = isOpen;
    const body = main.querySelector('[data-secbody="' + key + '"]');
    const caret = main.querySelector('[data-caret="' + key + '"]');
    if (body) body.style.display = isOpen ? '' : 'none';
    if (caret) caret.style.transform = 'rotate(' + (isOpen ? '180deg' : '0deg') + ')';
  }

  function explainerBody(){
    const cards = EXPLAIN.map(x =>
      '<div class="tt-card" style="margin:0;"><div style="font-weight:700;margin-bottom:4px;">' + x.t + '</div>' +
      '<div class="tt-asub">' + x.b + '</div></div>').join('');
    return '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;">' + cards + '</div>';
  }
  function simBody(){
    return '<div class="tt-asub" style="margin-bottom:10px;">Add months and type each month\u2019s profit and expenses. The results run through the real settlement engine, so they match the Settlements screen exactly. This is a sandbox — it saves nothing and resets when you leave.</div>' +
      '<div id="mf-sim"></div>';
  }

  function payerOpts(sel){
    let o = '<option value="pot"' + (sel === 'pot' ? ' selected' : '') + '>From the pot</option>';
    for (let k = 1; k <= pmax(); k++) { const v = 'u' + k; o += '<option value="' + v + '"' + (sel === v ? ' selected' : '') + '>P' + k + ' paid it</option>'; }
    return o;
  }
  function expRow(x, i, j){
    return '<div class="mf-exp">' +
      '<input class="mf-inp" type="number" min="0" step="1" inputmode="numeric" data-mf="eamt" data-i="' + i + '" data-j="' + j + '" value="' + esc(x.amt) + '" placeholder="\u20b9 amount" aria-label="Expense amount">' +
      '<select class="mf-inp" data-mf="epot" data-i="' + i + '" data-j="' + j + '" aria-label="Pot"><option value="car"' + (x.pot !== 'travel' ? ' selected' : '') + '>Car</option><option value="travel"' + (x.pot === 'travel' ? ' selected' : '') + '>Travel</option></select>' +
      '<select class="mf-inp" data-mf="eby" data-i="' + i + '" data-j="' + j + '" aria-label="Paid by">' + payerOpts(x.by) + '</select>' +
      '<button class="mf-x" data-mf="delexp" data-i="' + i + '" data-j="' + j + '" aria-label="Remove expense" title="Remove">\u00d7</button>' +
      '</div>';
  }
  function monthCard(mo, i, data){
    const hasExp = mo.exps.length > 0;
    const addBtn = '<button class="tt-abtn soft" data-mf="addexp" data-i="' + i + '">+ Add expense</button>';
    // No expenses yet → "Expenses … [+ Add]" on one line. Once added → header + full-width
    // rows (each with a delete), and the Add button drops to its own line below.
    const expSection = hasExp
      ? '<div class="mf-explabel">Expenses</div>' +
        '<div class="mf-exp mf-exp-hd"><span>Amount</span><span>Pot</span><span>Paid by</span><span></span></div>' +
        mo.exps.map((x, j) => expRow(x, i, j)).join('') +
        '<div class="mf-addexp-row">' + addBtn + '</div>'
      : '<div class="mf-exphd"><span class="mf-explabel mf-explabel-flush">Expenses</span>' + addBtn + '</div>';
    return '<div class="tt-card mf-month">' +
      '<div class="mf-month-hd"><b>' + ymLabel(i) + '</b>' +
        '<button class="tt-abtn" data-mf="delmonth" data-i="' + i + '">Remove</button></div>' +
      '<div class="mf-io">' +
        '<div class="mf-in">' +
          '<div class="mf-tag">You enter</div>' +
          '<div class="mf-profits">' +
            '<label class="tt-field"><span>Travel profit</span><input type="number" step="1" inputmode="numeric" data-mf="t" data-i="' + i + '" value="' + esc(mo.t) + '" placeholder="\u20b9 net"></label>' +
            '<label class="tt-field"><span>Car profit</span><input type="number" step="1" inputmode="numeric" data-mf="c" data-i="' + i + '" value="' + esc(mo.c) + '" placeholder="\u20b9 net"></label>' +
          '</div>' +
          expSection +
        '</div>' +
        '<div class="mf-out" data-mfres="' + i + '">' + monthResult(data, i) + '</div>' +
      '</div>' +
    '</div>';
  }
  function controls(){
    return '<div class="tt-card mf-controls">' +
      '<div class="mf-profits">' +
      '<label class="tt-field"><span>Travel pot partners</span><input type="number" min="1" max="8" step="1" data-mf="tcount" value="' + state.tCount + '"></label>' +
      '<label class="tt-field"><span>Car pot partners</span><input type="number" min="1" max="8" step="1" data-mf="ccount" value="' + state.cCount + '"></label>' +
      '</div><div class="tt-asub mf-controls-note">Partners are named P1, P2\u2026 The first N share each pot, so lower numbers can be in both pots and higher ones only in the larger pot.</div></div>';
  }

  // group deferred claims by payer + pot → "P1 ₹5,000 (car)"
  function deferredList(r){
    const g = {};
    (r.pools.pendingClaimsTravel || []).forEach(c => { const k = c.payer + '|travel'; g[k] = (g[k] || 0) + c.amount; });
    (r.pools.pendingClaimsCar || []).forEach(c => { const k = c.payer + '|car'; g[k] = (g[k] || 0) + c.amount; });
    return Object.keys(g).map(k => { const [u, pot] = k.split('|'); return 'P' + u + ' ' + money(g[k]) + ' (' + pot + ')'; }).join(' · ');
  }
  function potsCompact(r){
    const p = r.pools;
    const line = (k, v, sub, amber) => '<div class="mf-pot' + (amber ? ' amber' : '') + '"><span class="mf-pot-k">' + k + '</span><b class="mf-pot-v">' + v + '</b>' + (sub ? '<em class="mf-pot-s">' + sub + '</em>' : '') + '</div>';
    const potSub = (net, potExp, balIn) => 'net ' + money(net) + (potExp > 0 ? ' − pot exp ' + money(potExp) : '') + (balIn < 0 ? ' − carried-in loss ' + money(-balIn) : balIn > 0 ? ' + reserved-in ' + money(balIn) : '');
    let h = line('Travel pot', money(p.travelDist), potSub(p.travelNet, p.travelPotExp, p.balanceInTravel)) +
            line('Car pot', money(p.carDist), potSub(p.carNet, p.carPotExp, p.balanceInCar)) +
            line('Reimbursed', money(p.reimburse));
    const def = (p.reimburseDeferredTravel || 0) + (p.reimburseDeferredCar || 0);
    if (def > 0) {
      const reserved = (p.reservedTravel || 0) + (p.reservedCar || 0);
      h += line('Deferred', money(def), 'owed to ' + deferredList(r) + (reserved > 0 ? ' · ' + money(reserved) + ' reserved in pot' : ''), true);
    }
    const coT = p.carryOutTravel || 0, coC = p.carryOutCar || 0;
    if (coT < 0 || coC < 0) {
      const parts = []; if (coT < 0) parts.push('travel ' + money(coT)); if (coC < 0) parts.push('car ' + money(coC));
      h += line('Carried to next month', money(coT + coC), parts.join(' · '), true);
    }
    return '<div class="mf-pots">' + h + '</div>';
  }
  function partnerMini(r){
    const rows = r.partners.filter(p => p.travel || p.car || p.reimburse || p.total);
    if (!rows.length) return '<div class="tt-asub" style="margin-top:8px;">Nobody is paid this month (money is being carried or reserved).</div>';
    const body = rows.map(p => '<tr><td>' + esc(p.name) + '</td>' +
      '<td class="tt-ref tt-tnum">' + money(p.travel) + '</td>' +
      '<td class="tt-ref tt-tnum">' + money(p.car) + '</td>' +
      '<td class="tt-ref tt-tnum">' + money(p.reimburse) + '</td>' +
      '<td class="tt-ref tt-tnum"><b>' + money(p.total) + '</b></td></tr>').join('');
    return '<div class="tt-scrollx" style="margin-top:8px;"><table class="tt-t">' +
      '<thead><tr><th>Partner</th><th>Travel</th><th>Car</th><th>Reimburse</th><th>Total</th></tr></thead>' +
      '<tbody>' + body + '</tbody></table></div>';
  }
  // one month's computed settlement (the "Settles to" panel beside its inputs)
  function monthResult(data, i){
    const r = computeSettlement(data, ymOf(i));
    return '<div class="mf-tag">Settles to</div>' + potsCompact(r) + partnerMini(r);
  }

  // value edits only repaint result panels (input nodes untouched → focus kept);
  // an earlier month can change a later one's carry-forward, so repaint them all.
  function renderResults(){
    const data = buildData();
    state.months.forEach((mo, i) => {
      const el = main.querySelector('[data-mfres="' + i + '"]');
      if (el) el.innerHTML = monthResult(data, i);
    });
  }
  function renderSim(){
    const el = main.querySelector('#mf-sim'); if (!el) return;
    const data = buildData();
    const monthsHtml = state.months.length
      ? state.months.map((mo, i) => monthCard(mo, i, data)).join('')
      : '<div class="tt-card"><div class="tt-empty">No months yet. Add one to see how a month settles.</div></div>';
    el.innerHTML = controls() + monthsHtml +
      '<div class="mf-addrow"><button class="tt-btn ghost" data-mf="addmonth">' + svg(I.plus) + 'Add month</button>' +
      (state.months.length ? ' <button class="tt-btn ghost" data-mf="clear">Clear all</button>' : '') + '</div>';
    wireSim();
  }
  function wireSim(){
    const el = main.querySelector('#mf-sim'); if (!el) return;
    el.querySelectorAll('[data-mf]').forEach(node => {
      const key = node.getAttribute('data-mf');
      const i = node.hasAttribute('data-i') ? Number(node.getAttribute('data-i')) : null;
      const j = node.hasAttribute('data-j') ? Number(node.getAttribute('data-j')) : null;
      switch (key) {
        case 'addmonth': node.addEventListener('click', () => { state.months.push(blankMonth()); renderSim(); }); break;
        case 'clear':    node.addEventListener('click', () => { state.months = []; renderSim(); }); break;
        case 'delmonth': node.addEventListener('click', () => { state.months.splice(i, 1); renderSim(); }); break;
        case 'addexp':   node.addEventListener('click', () => { state.months[i].exps.push(blankExp()); renderSim(); }); break;
        case 'delexp':   node.addEventListener('click', () => { state.months[i].exps.splice(j, 1); renderSim(); }); break;
        case 'tcount':   node.addEventListener('change', () => { state.tCount = clampCount(node.value); renderSim(); }); break;
        case 'ccount':   node.addEventListener('change', () => { state.cCount = clampCount(node.value); renderSim(); }); break;
        case 't':    node.addEventListener('input', () => { state.months[i].t = node.value; renderResults(); }); break;
        case 'c':    node.addEventListener('input', () => { state.months[i].c = node.value; renderResults(); }); break;
        case 'eamt': node.addEventListener('input', () => { state.months[i].exps[j].amt = node.value; renderResults(); }); break;
        case 'epot': node.addEventListener('change', () => { state.months[i].exps[j].pot = node.value; renderResults(); }); break;
        case 'eby':  node.addEventListener('change', () => { state.months[i].exps[j].by = node.value; renderResults(); }); break;
      }
    });
  }

  main.innerHTML =
    '<div class="tt-head"><div><h1 class="tt-h1">How money flows</h1>' +
    '<div class="tt-lede">A tour of how each month\u2019s money is worked out — and a sandbox to try it. Nothing here touches real data.</div></div>' +
    '<div class="tt-actions"><button class="tt-btn prim" data-mf-chrome="trysim">' + svg(I.rev) + 'Try Simulator</button></div></div>' +
    section('how', 'How it works', explainerBody()) +
    section('sim', 'Try it — live simulator', simBody());
  renderSim();

  main.querySelectorAll('[data-sectoggle]').forEach(btn =>
    btn.addEventListener('click', () => { const k = btn.getAttribute('data-sectoggle'); setSection(k, !open[k]); }));
  const trySim = main.querySelector('[data-mf-chrome="trysim"]');
  if (trySim) trySim.addEventListener('click', () => {
    setSection('how', false);
    setSection('sim', true);
    const body = main.querySelector('[data-secbody="sim"]');
    if (body) body.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}
