// settlelib.js — pure settlement engine (no DOM, no network; unit-testable).
// Cash basis, all-or-nothing, collection-month recognition. Two pots:
//   travel pot ← travel net ;  car pot ← standalone car net + travel-origin car net
// Split is equal among the effective version's members (resolved by BOOKING date);
// recognition MONTH is the month the booking became fully paid. Cancellation emits a
// reversal (−net) in ym(cancelled_at). Residuals rotate. See MONEY_FLOW.md.
// An expense reduces its category's pot; if a partner paid it they're reimbursed in
// full, if it was paid from the pot (paid_by_user_id null) there's no reimbursement.
//
// PER-POT RUNNING BALANCE + REIMBURSEMENT WATERFALL (travel and car SEPARATELY — different
// memberships, so a car loss/claim never touches the travel pot). Each pot carries a signed
// running balance plus a FIFO queue of unpaid partner reimbursement claims, rolled forward
// from the first active month (see rollForward). Each month, per pot:
//   1. balance += booking net (incl. reversals) − pot-paid expenses (null payer).
//   2. Append this month's partner-paid expense claims (FIFO by date, then id) behind any
//      already carried.
//   3. Pay claims OLDEST-FIRST, ALL-OR-NOTHING, BLOCKING: pay the oldest in full while the
//      balance covers it; stop at the first it cannot (newer claims wait behind it).
//   4. If any claim is still pending → RESERVE: distribute ₹0 and carry the whole balance
//      forward (a positive balance accumulates toward the claim). Otherwise distribute
//      max(0, balance) and carry min(0, balance) as a loss.
// So reimbursements are paid only out of a pot's positive overflow, after its carried losses
// are covered and before any profit is split; an unaffordable claim (and the positive balance
// reserved for it) carries forward until a later month can cover it in full. Pot-paid expenses
// are unchanged — pure pot reductions that carry as losses. Everything is derived purely from
// the data (no stored carry), so months must be settled oldest-first (each reads the previous
// finalized month). A month with no carried balance, no carried claim, every claim paid and a
// non-negative pot distributes EXACTLY the ordinary per-booking split (matching the non-carry
// case), so such a month never goes stale.
//
// detail[] and blockers[] carry rich per-booking fields (customer, dates, cost
// components, per-partner shares, payments-to-date) so a PDF can render a full
// breakdown without re-deriving any money. The money totals are unchanged.

const num = (v) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const ym = (s) => (s ? String(s).slice(0, 10).slice(0, 7) : null);

export function carAmount(c){
  if (!c) return null;
  if (c.pricing_type === 'distance') return c.distance_km == null || c.distance_km === '' ? null : (num(c.base_fare)||0) + num(c.distance_km)*(num(c.per_km_rate)||0);
  return num(c.flat_fare) || 0;
}
export const carNet = (c) => { const a = carAmount(c); return a == null ? null : a - (num(c.commission)||0) - (num(c.toll)||0) - (num(c.driver_cost)||0); };
export const travelNet = (b) => (num(b.booking_amount)||0) - (num(b.cost_except_car)||0) - (num(b.car_cost)||0) - (num(b.commission)||0);
const travelGross = (b) => num(b.booking_amount) || 0;
const bookDate = (b) => b.end_date || b.start_date || (b.created_at ? String(b.created_at).slice(0, 10) : null);

// month the cumulative payments first reach gross (null if gross unknown or not fully paid)
export function fullPaidMonth(gross, date, pays){
  if (gross == null) return null;
  if (gross <= 0) return ym(date);
  let cum = 0;
  for (const p of pays.slice().sort((a, b) => String(a.received_on).localeCompare(String(b.received_on)))) {
    cum += (num(p.amount) || 0);
    if (cum >= gross) return ym(p.received_on);
  }
  return null;
}

// the exact DATE (YYYY-MM-DD) the cumulative payments first reach gross — the day a booking
// becomes fully paid (fullPaidMonth is this reduced to its month). null if gross is unknown
// or the booking is not yet fully paid. Used by the dashboard's custom date-range scope,
// which needs day-level recognition rather than a whole month.
export function fullPaidDate(gross, date, pays){
  if (gross == null) return null;
  if (gross <= 0) return date ? String(date).slice(0, 10) : null;
  let cum = 0;
  for (const p of pays.slice().sort((a, b) => String(a.received_on).localeCompare(String(b.received_on)))) {
    cum += (num(p.amount) || 0);
    if (cum >= gross) return String(p.received_on).slice(0, 10);
  }
  return null;
}

// rotate-residual integer split of A among members[], residual starts at seed%n.
// Works for negative A too (floor division), so it also splits a withheld remainder.
export function distribute(A, members, seed){
  const n = members.length, out = {}; if (!n) return out;
  const q = Math.floor(A / n); let r = A - q * n;   // r ∈ [0, n)
  const off = ((seed % n) + n) % n;
  for (let i = 0; i < n; i++) out[members[i]] = q;
  for (let i = 0; i < r; i++) out[members[(off + i) % n]] += 1;
  return out;
}

function resolveMembers(versions, stream, date){
  const vs = versions.filter(v => v.stream === stream && String(v.effective_from) <= String(date));
  if (!vs.length) return null;
  vs.sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)));
  return (vs[0].members || []).map(m => m.user_id);
}

// {uid: share} → {uid: sign*share}; null/undefined → {}
const applySign = (d, sign) => { const o = {}; if (d) for (const k in d) o[k] = sign * d[k]; return o; };

// Raw recognition for ONE month, before carry-forward. Returns the month's pools,
// per-partner raw shares, per-booking detail[], and blockers. `poolsOnly` skips the
// per-partner / detail / blocker work (used by the carry roll-forward, which needs only
// the two pot nets) — the pool arithmetic itself is identical, so it stays the single
// source of truth for the pot math.
function recognizeMonth(data, month, poolsOnly){
  const travel = data.travel || [], car = data.car || [], payments = data.payments || [],
        expenses = data.expenses || [], versions = data.versions || [];
  const payT = {}, payC = {};
  payments.forEach(p => { if (p.travel_booking_id != null) (payT[p.travel_booking_id] = payT[p.travel_booking_id] || []).push(p);
                          if (p.car_booking_id != null) (payC[p.car_booking_id] = payC[p.car_booking_id] || []).push(p); });
  const linkedCar = {}; car.forEach(c => { if (c.origin === 'travel' && c.travel_booking_id != null) linkedCar[c.travel_booking_id] = c; });

  const per = {}; const ensure = (uid) => (per[uid] = per[uid] || { travel: 0, car: 0, reimburse: 0 });
  const pools = { travelNet: 0, carNet: 0, travelExp: 0, carExp: 0, travelPotExp: 0, carPotExp: 0 };
  const blockers = [], detail = [], claims = [];
  function addPool(agg, net, members, seed, sign){
    if (!members) return null;
    const d = distribute(net, members, seed);
    for (const uid in d) ensure(uid)[agg] += sign * d[uid];
    return d;
  }

  // ---- travel bookings (+ their linked car) ----
  travel.forEach(b => {
    const date = bookDate(b), net = travelNet(b);
    const fp = fullPaidMonth(travelGross(b), date, payT[b.id] || []);
    const lc = linkedCar[b.id], cNet = lc ? carNet(lc) : null;
    const signs = [];
    if (fp === month) signs.push(1);
    if (b.cancelled && ym(b.cancelled_at) === month && fp != null) signs.push(-1);
    if (!signs.length) return;
    const tm = resolveMembers(versions, 'travel', date);
    if (!tm) { if (!poolsOnly) blockers.push({ kind: 'no-version', ref: b.display_id, reason: 'no travel split version at ' + date }); }
    else for (const sign of signs) {
      pools.travelNet += sign * net;
      if (!poolsOnly) {
        const sh = addPool('travel', net, tm, b.id, sign);
        detail.push({ pool: 'travel', kind: sign > 0 ? 'recognize' : 'reverse', ref: b.display_id, id: b.id, btype: 'travel',
          customer: b.customer_name, phone: b.customer_phone, start: b.start_date, end: b.end_date, pax: b.pax,
          gross: travelGross(b),
          comp: { costExceptCar: num(b.cost_except_car)||0, carCost: num(b.car_cost)||0, commission: num(b.commission)||0 },
          net: sign * net, shares: applySign(sh, sign) });
      }
    }
    if (lc && cNet != null) {
      const cm = resolveMembers(versions, 'car', date);
      if (!cm) { if (!poolsOnly) blockers.push({ kind: 'no-version', ref: b.display_id + ' (car)', reason: 'no car split version at ' + date }); }
      else for (const sign of signs) {
        pools.carNet += sign * cNet;
        if (!poolsOnly) {
          const sh = addPool('car', cNet, cm, lc.id, sign);
          detail.push({ pool: 'car', kind: sign > 0 ? 'recognize' : 'reverse', ref: b.display_id + ' (car)', id: lc.id, btype: 'car-linked',
            customer: b.customer_name, route: lc.route, start: lc.start_date, end: lc.end_date,
            fare: carAmount(lc),
            comp: { commission: num(lc.commission)||0, toll: num(lc.toll)||0, driverCost: num(lc.driver_cost)||0,
                    pricing: lc.pricing_type, flatFare: lc.flat_fare, baseFare: lc.base_fare, perKm: lc.per_km_rate, distanceKm: lc.distance_km },
            net: sign * cNet, shares: applySign(sh, sign) });
        }
      }
    }
  });

  // ---- standalone car bookings ----
  car.filter(c => c.origin === 'standalone').forEach(c => {
    const date = bookDate(c), net = carNet(c);
    if (net == null) return;
    const fp = fullPaidMonth(carAmount(c), date, payC[c.id] || []);
    const signs = [];
    if (fp === month) signs.push(1);
    if (c.cancelled && ym(c.cancelled_at) === month && fp != null) signs.push(-1);
    if (!signs.length) return;
    const cm = resolveMembers(versions, 'car', date);
    if (!cm) { if (!poolsOnly) blockers.push({ kind: 'no-version', ref: c.display_id, reason: 'no car split version at ' + date }); }
    else for (const sign of signs) {
      pools.carNet += sign * net;
      if (!poolsOnly) {
        const sh = addPool('car', net, cm, c.id, sign);
        detail.push({ pool: 'car', kind: sign > 0 ? 'recognize' : 'reverse', ref: c.display_id, id: c.id, btype: 'car',
          customer: c.vendor_name || null, route: c.route, duty: c.duty_type, start: c.start_date, end: c.end_date,
          fare: carAmount(c),
          comp: { commission: num(c.commission)||0, toll: num(c.toll)||0, driverCost: num(c.driver_cost)||0,
                  pricing: c.pricing_type, flatFare: c.flat_fare, baseFare: c.base_fare, perKm: c.per_km_rate, distanceKm: c.distance_km },
          net: sign * net, shares: applySign(sh, sign) });
      }
    }
  });

  // ---- expenses dated in the month ----
  // Pot reduction is shared among the pot's members (ordinary-path per-partner shares).
  // A pot-paid expense (null payer) reduces the pot with no reimbursement; a partner-paid
  // expense becomes a reimbursement CLAIM, settled by the waterfall in computeSettlement
  // (paid only from positive overflow — no longer always paid in its own month).
  expenses.forEach(e => {
    if (ym(e.date) !== month) return;
    const stream = e.category === 'agency' ? 'travel' : 'car', amt = num(e.amount) || 0;
    const members = resolveMembers(versions, stream, e.date);
    let sh = null;
    if (!members) { if (!poolsOnly) blockers.push({ kind: 'no-version', ref: 'expense #' + e.id, reason: 'no ' + stream + ' split version at ' + e.date }); }
    else {
      if (stream === 'travel') pools.travelExp += amt; else pools.carExp += amt;
      if (e.paid_by_user_id == null) { if (stream === 'travel') pools.travelPotExp += amt; else pools.carPotExp += amt; }
      if (!poolsOnly) sh = addPool(stream, amt, members, e.id, -1);
    }
    if (e.paid_by_user_id != null) claims.push({ stream, amount: amt, payer: e.paid_by_user_id, date: e.date, id: e.id });
    if (!poolsOnly) detail.push({ pool: stream, kind: 'expense', ref: 'expense #' + e.id, id: e.id, btype: 'expense',
      reason: e.reason, category: e.category, date: e.date, amount: amt, paidBy: e.paid_by_user_id,
      net: -amt, shares: applySign(sh, -1), reimburse: e.paid_by_user_id != null ? amt : 0 });
  });

  // ---- blockers: trips that have ended but aren't recognizable yet. Attributed to the
  // month the trip ENDED (sinceMonth) and surfaced from that month onward (up to the one
  // being viewed) — so a blocker appears the month it arises and then rolls forward until
  // the booking is fully paid, instead of showing on every month at once.
  if (!poolsOnly) {
    const todayStr = new Date().toISOString().slice(0, 10);
    travel.concat(car.filter(c => c.origin === 'standalone')).forEach(b => {
      if (b.cancelled) return;
      const isTravel = b.booking_amount !== undefined;
      const g = isTravel ? travelGross(b) : carAmount(b);
      const pays = ((isTravel ? payT[b.id] : payC[b.id]) || []).slice().sort((a, b2) => String(a.received_on).localeCompare(String(b2.received_on)));
      const paid = pays.reduce((s, p) => s + (num(p.amount) || 0), 0);
      const fp = fullPaidMonth(g, bookDate(b), pays);
      const when = b.end_date || b.start_date || '';
      const em = ym(when);
      if (fp == null && when && when <= todayStr && em <= month)
        blockers.push({ kind: 'unrecognized', ref: b.display_id, reason: g == null ? 'amount pending (enter distance)' : 'not fully paid',
          btype: isTravel ? 'travel' : 'car', customer: isTravel ? b.customer_name : (b.vendor_name || null),
          route: isTravel ? null : b.route, start: b.start_date, end: b.end_date, sinceMonth: em,
          gross: g, paid, outstanding: g == null ? null : (g - paid),
          payments: pays.map(p => ({ amount: num(p.amount) || 0, on: p.received_on, note: p.note })) });
    });
  }

  return { pools, per, detail, blockers, claims };
}

// Distinct YYYY-MM months that carry any activity (bookings, payments, expenses,
// cancellations, existing settlements). Sorted ascending. Pure.
function monthsWithActivity(data){
  const set = new Set();
  const add = (s) => { const m = s && String(s).slice(0, 7); if (m && /^\d{4}-\d{2}$/.test(m)) set.add(m); };
  (data.travel || []).forEach(b => { add(b.start_date); add(b.end_date); add(b.cancelled_at); });
  (data.car || []).forEach(c => { add(c.start_date); add(c.end_date); add(c.cancelled_at); });
  (data.payments || []).forEach(p => add(p.received_on));
  (data.expenses || []).forEach(e => add(e.date));
  (data.settlements || []).forEach(s => add(s.period_month));
  return [...set].sort();
}

// One pot's monthly waterfall, given its carry-in state. Pure, and the single source of
// truth for the carry math (used by both rollForward and computeSettlement).
//   stateIn = { balance (signed), pending[] (FIFO claims carried in) }
//   net     = this month's recognized booking net for the pot (incl. reversals)
//   potExp  = this month's POT-PAID expenses for the pot (null payer — reduce the pot)
//   claims  = this month's PARTNER-PAID expense claims [{ amount, payer, date, id }]
// Returns { dist, balanceOut, pending[], paid[] } — see the header note for the rules.
export function stepPot(stateIn, net, potExp, claims){
  let bal = stateIn.balance + net - potExp;
  const queue = stateIn.pending.concat(
    claims.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.id - b.id))
  );
  const paid = [];
  let i = 0;
  while (i < queue.length && bal >= queue[i].amount) { bal -= queue[i].amount; paid.push(queue[i]); i++; }
  const pending = queue.slice(i);
  let dist, balanceOut;
  if (pending.length === 0) { dist = Math.max(0, bal); balanceOut = Math.min(0, bal); }
  else { dist = 0; balanceOut = bal; }   // reserve the whole balance toward the pending claim
  return { dist, balanceOut, pending, paid };
}

// Roll every earlier active month forward to get each pot's carry-in state for `month`:
// { balance (signed), pending[] (FIFO claims) }. Pure — derived entirely from the data
// (no stored carry), which is why months settle oldest-first (each reads the previous
// finalized month). Returns { travel, car }.
export function rollForward(data, month){
  const months = monthsWithActivity(data).filter(m => m < month);
  let st = { travel: { balance: 0, pending: [] }, car: { balance: 0, pending: [] } };
  for (const m of months){
    const { pools, claims } = recognizeMonth(data, m, true);
    const tv = stepPot(st.travel, pools.travelNet, pools.travelPotExp, claims.filter(c => c.stream === 'travel'));
    const cv = stepPot(st.car,    pools.carNet,    pools.carPotExp,    claims.filter(c => c.stream === 'car'));
    st = { travel: { balance: tv.balanceOut, pending: tv.pending },
           car:    { balance: cv.balanceOut, pending: cv.pending } };
  }
  return st;
}

// data = { travel, car, payments, expenses, versions, users, settlements }
export function computeSettlement(data, month){
  const versions = data.versions || [], users = data.users || [], settlements = data.settlements || [];
  const { pools, per, detail, blockers, claims } = recognizeMonth(data, month, false);

  // ---- per-pot running balance + reimbursement waterfall ----
  const stIn = rollForward(data, month);
  const [yy, mm] = month.split('-').map(Number);
  const monthEnd = month + '-' + String(new Date(yy, mm, 0).getDate()).padStart(2, '0');
  const travelMembers = resolveMembers(versions, 'travel', monthEnd) || [];
  const carMembers = resolveMembers(versions, 'car', monthEnd) || [];
  const seed = yy * 12 + (mm - 1);
  const ensure = (uid) => (per[uid] = per[uid] || { travel: 0, car: 0, reimburse: 0 });

  const tv = stepPot(stIn.travel, pools.travelNet, pools.travelPotExp, claims.filter(c => c.stream === 'travel'));
  const cv = stepPot(stIn.car,    pools.carNet,    pools.carPotExp,    claims.filter(c => c.stream === 'car'));

  // Finalize one pot's per-partner PROFIT shares. ORDINARY (no carried balance, no carried
  // claim, every claim paid this month, pot non-negative ⇒ balanceOut 0) keeps the per-booking
  // / per-expense shares recognizeMonth already built (dist == net − all expenses). Otherwise
  // the pot's shares are REBUILT as a clean equal split of what is actually distributed, seeded
  // by the month, among the month's members. Reimbursements are credited separately (from paid).
  function finalizePot(agg, stateIn, step, members){
    const ordinary = stateIn.balance === 0 && stateIn.pending.length === 0
                     && step.pending.length === 0 && step.balanceOut === 0;
    if (!ordinary) {
      for (const uid in per) per[uid][agg] = 0;
      const split = distribute(step.dist, members, seed);
      for (const uid in split) ensure(uid)[agg] = split[uid];
    }
  }
  finalizePot('travel', stIn.travel, tv, travelMembers);
  finalizePot('car',    stIn.car,    cv, carMembers);

  // reimbursements PAID this month = affordable this-month claims + any carried ones now covered
  const paidAll = tv.paid.concat(cv.paid);
  paidAll.forEach(c => { ensure(c.payer).reimburse += c.amount; });
  const reimbursePaid = paidAll.reduce((s, c) => s + c.amount, 0);
  new Set([...travelMembers, ...carMembers, ...paidAll.map(c => c.payer)]).forEach(uid => ensure(uid));

  const sumAmt = (arr) => arr.reduce((s, c) => s + c.amount, 0);
  // expose the balance / carry / reimbursement state to the UI / PDF
  Object.assign(pools, {
    travelPotRaw: pools.travelNet - pools.travelExp, carPotRaw: pools.carNet - pools.carExp,
    travelDist: tv.dist, carDist: cv.dist,
    reimburse: reimbursePaid,
    reimbursePaidTravel: sumAmt(tv.paid), reimbursePaidCar: sumAmt(cv.paid),
    // signed running balance per pot
    balanceInTravel: stIn.travel.balance, balanceInCar: stIn.car.balance,
    balanceOutTravel: tv.balanceOut, balanceOutCar: cv.balanceOut,
    // loss portion only (≤ 0) — what the existing summary / PDF read
    carryInTravel: Math.min(0, stIn.travel.balance), carryInCar: Math.min(0, stIn.car.balance),
    carryOutTravel: Math.min(0, tv.balanceOut), carryOutCar: Math.min(0, cv.balanceOut),
    // positive balance reserved for a still-pending claim (≥ 0)
    reservedTravel: tv.pending.length ? Math.max(0, tv.balanceOut) : 0,
    reservedCar: cv.pending.length ? Math.max(0, cv.balanceOut) : 0,
    // partner reimbursement claims deferred to a later month (carried OUT) and carried IN
    reimburseDeferredTravel: sumAmt(tv.pending), reimburseDeferredCar: sumAmt(cv.pending),
    pendingClaimsTravel: tv.pending, pendingClaimsCar: cv.pending,
    pendingInTravel: stIn.travel.pending, pendingInCar: stIn.car.pending,
    paidClaimsTravel: tv.paid, paidClaimsCar: cv.paid,
  });

  // carry entries in the detail ledger — loss portion (unchanged for the existing breakdown)
  if (pools.carryInTravel < 0) detail.push({ btype: 'carry', pool: 'travel', kind: 'carry-in', amount: pools.carryInTravel });
  if (pools.carryInCar < 0)    detail.push({ btype: 'carry', pool: 'car',    kind: 'carry-in', amount: pools.carryInCar });
  if (pools.carryOutTravel < 0) detail.push({ btype: 'carry', pool: 'travel', kind: 'carry-out', amount: pools.carryOutTravel });
  if (pools.carryOutCar < 0)    detail.push({ btype: 'carry', pool: 'car',    kind: 'carry-out', amount: pools.carryOutCar });

  // ---- partners + staleness vs existing settlement snapshots ----
  const nameOf = (uid) => { const u = users.find(x => x.id === uid); return u ? u.name : ('#' + uid); };
  const settledMap = {}; settlements.forEach(s => { if (s.period_month === month) settledMap[s.user_id] = s; });
  const uids = new Set(Object.keys(per).map(Number)); Object.keys(settledMap).forEach(u => uids.add(Number(u)));
  travelMembers.forEach(u => uids.add(Number(u)));
  carMembers.forEach(u => uids.add(Number(u)));
  const partners = [...uids].map(uid => {
    const p = per[uid] || { travel: 0, car: 0, reimburse: 0 };
    const total = p.travel + p.car + p.reimburse;
    const s = settledMap[uid], settled = !!s, snap = s ? (num(s.amount_snapshot) || 0) : null;
    return { user_id: uid, name: nameOf(uid), travel: p.travel, car: p.car, reimburse: p.reimburse, total,
             settled, snapshot: snap, stale: settled && snap !== total, delta: settled ? total - snap : 0 };
  }).sort((a, b) => a.user_id - b.user_id);

  return { month, pools, partners, blockers, detail };
}
