// settlelib.js — pure settlement engine (no DOM, no network; unit-testable).
// Cash basis, all-or-nothing, collection-month recognition. Two pots:
//   travel pot ← travel net ;  car pot ← standalone car net + travel-origin car net
// Split is equal among the effective version's members (resolved by BOOKING date);
// recognition MONTH is the month the booking became fully paid. Cancellation emits a
// reversal (−net) in ym(cancelled_at). Residuals rotate. See MONEY_FLOW.md.
// An expense reduces its category's pot; if a partner paid it they're reimbursed in
// full, if it was paid from the pot (paid_by_user_id null) there's no reimbursement.
//
// NEGATIVE-MONTH CARRY-FORWARD (per pot, single-hop chain). If a pot's net for the
// month is negative it distributes ₹0 and carries that negative into the SAME pot next
// month, where it nets against that month's net before anyone is paid. Carry accumulates
// through consecutive negative months (each month's carry-out already folds in the
// previous one), so a month only ever reads the immediately-preceding month's carry.
// Travel and car carry SEPARATELY (different memberships — a car loss never touches the
// travel pot). Reimbursements are ALWAYS paid in their own month; only the shared pot
// loss carries. The carry is derived purely from the data (rolled forward from the first
// active month), so nothing extra is stored — settle-in-order (enforced in the UI)
// guarantees each month is finalized before the next. Mechanically, the carry is applied
// as a per-member equal deduction R = rawPotNet − distributed on top of the existing raw
// per-booking shares, so a month with no carry and a non-negative pot computes EXACTLY as
// before (R = 0) and never goes stale.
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
  const pools = { travelNet: 0, carNet: 0, travelExp: 0, carExp: 0, reimburse: 0 };
  const blockers = [], detail = [];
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
  expenses.forEach(e => {
    if (ym(e.date) !== month) return;
    const stream = e.category === 'agency' ? 'travel' : 'car', amt = num(e.amount) || 0;
    const members = resolveMembers(versions, stream, e.date);
    let sh = null;
    if (!members) { if (!poolsOnly) blockers.push({ kind: 'no-version', ref: 'expense #' + e.id, reason: 'no ' + stream + ' split version at ' + e.date }); }
    else { if (stream === 'travel') pools.travelExp += amt; else pools.carExp += amt; if (!poolsOnly) sh = addPool(stream, amt, members, e.id, -1); }
    // reimburse the payer — UNLESS it was paid from the pot (paid_by_user_id null):
    // then there's no reimbursement, so the pot reduction above is the whole effect.
    if (e.paid_by_user_id != null) { pools.reimburse += amt; if (!poolsOnly) ensure(e.paid_by_user_id).reimburse += amt; }
    if (!poolsOnly) detail.push({ pool: stream, kind: 'expense', ref: 'expense #' + e.id, id: e.id, btype: 'expense',
      reason: e.reason, category: e.category, date: e.date, amount: amt, paidBy: e.paid_by_user_id,
      net: -amt, shares: applySign(sh, -1), reimburse: amt });
  });

  // ---- blockers: trips that have ended but aren't recognizable yet (month-agnostic) ----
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
      if (fp == null && when && when <= todayStr)
        blockers.push({ kind: 'unrecognized', ref: b.display_id, reason: g == null ? 'amount pending (enter distance)' : 'not fully paid',
          btype: isTravel ? 'travel' : 'car', customer: isTravel ? b.customer_name : (b.vendor_name || null),
          route: isTravel ? null : b.route, start: b.start_date, end: b.end_date,
          gross: g, paid, outstanding: g == null ? null : (g - paid),
          payments: pays.map(p => ({ amount: num(p.amount) || 0, on: p.received_on, note: p.note })) });
    });
  }

  return { pools, per, detail, blockers };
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

// Carry-forward INTO `month`, per pot (≤ 0 each). Rolls every earlier active month
// forward: each pot's (net − exp) plus its running carry; the negative leftover becomes
// the next month's carry-in. Single value per pot because each month already folded in
// the previous. Returns { travel, car }.
export function carryInto(data, month){
  const months = monthsWithActivity(data).filter(m => m < month);
  let carry = { travel: 0, car: 0 };
  for (const m of months){
    const { pools } = recognizeMonth(data, m, true);
    const tp = (pools.travelNet - pools.travelExp) + carry.travel;
    const cp = (pools.carNet - pools.carExp) + carry.car;
    carry = { travel: Math.min(0, tp), car: Math.min(0, cp) };
  }
  return carry;
}

// data = { travel, car, payments, expenses, versions, users, settlements }
export function computeSettlement(data, month){
  const versions = data.versions || [], users = data.users || [], settlements = data.settlements || [];
  const { pools, per, detail, blockers } = recognizeMonth(data, month, false);

  // ---- per-pot negative carry-forward ----
  const carryIn = carryInto(data, month);
  const [yy, mm] = month.split('-').map(Number);
  const monthEnd = month + '-' + String(new Date(yy, mm, 0).getDate()).padStart(2, '0');
  const travelMembers = resolveMembers(versions, 'travel', monthEnd) || [];
  const carMembers = resolveMembers(versions, 'car', monthEnd) || [];
  const travelPotRaw = pools.travelNet - pools.travelExp;
  const carPotRaw = pools.carNet - pools.carExp;
  const seed = yy * 12 + (mm - 1);
  const ensure = (uid) => (per[uid] = per[uid] || { travel: 0, car: 0, reimburse: 0 });
  // Apply carry to one pot. With NO carry-in and a non-negative pot, the raw per-booking
  // shares already in `per` are kept verbatim — so an ordinary month computes exactly as
  // before and never goes stale. Otherwise the pot's shares are REBUILT as a clean equal
  // split of what is actually distributed (max(0, net + carryIn)) among the month's
  // members; the negative leftover carries out. Reimbursements are never touched.
  function applyCarry(agg, potRaw, carryInV, members){
    const eff = potRaw + carryInV;
    const dist = Math.max(0, eff), carryOut = Math.min(0, eff);
    if (!(carryInV === 0 && potRaw >= 0)) {
      for (const uid in per) per[uid][agg] = 0;
      const split = distribute(dist, members, seed);
      for (const uid in split) ensure(uid)[agg] = split[uid];
    }
    return { dist, carryOut };
  }
  const tv = applyCarry('travel', travelPotRaw, carryIn.travel, travelMembers);
  const cv = applyCarry('car', carPotRaw, carryIn.car, carMembers);
  const travelDist = tv.dist, carDist = cv.dist;
  const carryOut = { travel: tv.carryOut, car: cv.carryOut };
  new Set([...travelMembers, ...carMembers]).forEach(uid => ensure(uid));

  // expose carry to the UI / PDF
  Object.assign(pools, {
    travelPotRaw, carPotRaw,
    carryInTravel: carryIn.travel, carryInCar: carryIn.car,
    carryOutTravel: carryOut.travel, carryOutCar: carryOut.car,
    travelDist, carDist,
  });

  // carry entries in the detail ledger (for the breakdown)
  if (carryIn.travel < 0) detail.push({ btype: 'carry', pool: 'travel', kind: 'carry-in', amount: carryIn.travel });
  if (carryIn.car < 0)    detail.push({ btype: 'carry', pool: 'car',    kind: 'carry-in', amount: carryIn.car });
  if (carryOut.travel < 0) detail.push({ btype: 'carry', pool: 'travel', kind: 'carry-out', amount: carryOut.travel });
  if (carryOut.car < 0)    detail.push({ btype: 'carry', pool: 'car',    kind: 'carry-out', amount: carryOut.car });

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
