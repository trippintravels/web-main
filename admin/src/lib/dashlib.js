// Pure data layer for the dashboard — turns raw API rows into the `D` object
// the design's build/draw functions already consume. No DOM, no network here,
// so it is unit-testable on its own.
import { fullPaidMonth, fullPaidDate } from '@/lib/settlelib.js';  // monthly revenue is cash-basis, aligned with the settlement engine

const D0 = () => { const t = new Date(); t.setHours(0,0,0,0); return t; };
const days = (s) => { if (!s) return null; const t = D0(); return Math.ceil((new Date(String(s).slice(0,10)) - t) / 864e5); };
const dpart = (s) => (s ? String(s).slice(0,10) : null);
const ym = (s) => (s ? String(s).slice(0,7) : null);
// month-key arithmetic: 'YYYY-MM' ± n months → 'YYYY-MM'
const ymAdd = (key, delta) => { const [y,m] = key.split('-').map(Number); const idx = y*12 + (m-1) + delta; return (Math.floor(idx/12)) + '-' + String((idx%12)+1).padStart(2,'0'); };
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const MONF = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const money = (n) => '₹' + Math.round(n || 0).toLocaleString('en-IN');
const moneyShort = (n) => { n = n || 0; return n >= 1e5 ? '₹' + (n/1e5).toFixed(2) + 'L' : money(n); };
// Signed short money for figures that can go negative (net after expenses): a real
// minus sign, abbreviated to L past a lakh in magnitude. HTML-only (never a PDF).
const moneySigned = (n) => { n = Math.round(n || 0); const a = Math.abs(n), s = a >= 1e5 ? '₹' + (a/1e5).toFixed(2) + 'L' : '₹' + a.toLocaleString('en-IN'); return (n < 0 ? '−' : '') + s; };
const fmtShort = (d) => d.getDate() + ' ' + MON[d.getMonth()];
const rel = (s) => { if (!s) return ''; const ms = Date.now() - new Date(String(s).replace(' ','T')+'Z').getTime();
  const h = Math.floor(ms/3.6e6); if (h < 1) return 'just now'; if (h < 24) return h + 'h ago';
  const d = Math.floor(h/24); return d + 'd ago'; };

const DOCS = [['insurance_expiry','Insurance'],['pollution_expiry','Pollution'],['fitness_expiry','Fitness'],
  ['permit_expiry','Permit'],['road_tax_expiry','Road tax'],['vltd_expiry','VLTD']];

const carAmount = (c) => {
  if (c.pricing_type === 'distance') return c.distance_km == null ? null : (c.base_fare||0) + c.distance_km*(c.per_km_rate||0);
  return c.flat_fare || 0;
};
const sevForDays = (n) => (n == null ? 'low' : n < 0 ? 'high' : n <= 7 ? 'high' : n <= 21 ? 'med' : 'low');
const expTag = (n) => (n < 0 ? 'Expired ' + Math.abs(n) + 'd' : 'Due in ' + n + ' day' + (n === 1 ? '' : 's'));

// Raw finance figures for a date range [from,to] (YYYY-MM-DD, inclusive) — the same
// recognition the dashboard's range primes use, but returning plain integer rupees so other
// callers (the Global Export summary) can reuse it without parsing formatted strings. Pure.
// Revenue/net are recognised on the DATE a booking becomes fully paid (a cancellation reverses
// at its cancelled_at); counts are by trip date; expenses by their date, cash by received_on.
export function computeRangeFinance(d, from, to) {
  const travel = d.travel || [], car = d.car || [], payments = d.payments || [], expenses = d.expenses || [];
  const inR = (ds) => ds != null && ds >= from && ds <= to;
  const travelAmt = (b) => b.booking_amount || 0;
  const travelNet = (b) => travelAmt(b) - (b.cost_except_car || 0) - (b.car_cost || 0) - (b.commission || 0);
  const carNet = (c) => { const a = carAmount(c); return a == null ? 0 : a - (c.commission || 0) - (c.toll || 0) - (c.driver_cost || 0); };
  const bookDate = (b) => b.end_date || b.start_date || dpart(b.created_at);
  const linkedCar = {}; car.forEach(c => { if (c.origin === 'travel' && c.travel_booking_id) linkedCar[c.travel_booking_id] = c; });
  const standalone = car.filter(c => c.origin === 'standalone');
  const payTList = {}, payCList = {};
  payments.forEach(p => { if (p.travel_booking_id != null) (payTList[p.travel_booking_id] = payTList[p.travel_booking_id] || []).push(p);
                          if (p.car_booking_id != null) (payCList[p.car_booking_id] = payCList[p.car_booking_id] || []).push(p); });
  let tc = 0, cc = 0, cl = 0, rG = 0, rN = 0, rExp = 0, rCash = 0;
  // Net profit split into its two internal "books" exactly as settlelib defines them, so each book
  // reconciles as gross − its own costs, and travelBook + carBook === netProfit by construction.
  // The car book holds both own-trip (linked) cars and standalone cars. Also recognised booking
  // counts and the cash split by booking type — all for the Global Export's deduction summary.
  let recT = 0, recC = 0, cashT = 0, cashC = 0;
  let tGross = 0, tCec = 0, tCarCost = 0, tComm = 0;     // travel book
  let cGross = 0, cComm = 0, cToll = 0, cDrv = 0;        // car book (own-trip + standalone)
  const nn = (v) => Number(v) || 0;
  travel.forEach(b => { if (inR(bookDate(b))) tc++; });
  car.forEach(c => { if (inR(bookDate(c))) { cc++; if (c.origin === 'travel') cl++; } });
  // one recognised travel booking, applied with sign +1 (recognition) or −1 (cancellation reversal)
  const applyTravel = (b, sign) => { const lc = linkedCar[b.id], g = travelAmt(b), n = travelNet(b) + (lc ? (carNet(lc) || 0) : 0);
    rG += sign * g; rN += sign * n; recT += sign;
    tGross += sign * g; tCec += sign * nn(b.cost_except_car); tCarCost += sign * nn(b.car_cost); tComm += sign * nn(b.commission);
    if (lc) { cGross += sign * (carAmount(lc) || 0); cComm += sign * nn(lc.commission); cToll += sign * nn(lc.toll); cDrv += sign * nn(lc.driver_cost); } };
  const applyStandalone = (c, sign) => { const g = carAmount(c) || 0;
    rG += sign * g; rN += sign * (carNet(c) || 0); recC += sign;
    cGross += sign * g; cComm += sign * nn(c.commission); cToll += sign * nn(c.toll); cDrv += sign * nn(c.driver_cost); };
  travel.forEach(b => { const fp = fullPaidDate(travelAmt(b), bookDate(b), payTList[b.id] || []);
    if (inR(fp)) applyTravel(b, 1);
    if (b.cancelled && b.cancelled_at && fp) { const cd = String(b.cancelled_at).slice(0, 10); if (inR(cd)) applyTravel(b, -1); } });
  standalone.forEach(c => { const fp = fullPaidDate(carAmount(c), bookDate(c), payCList[c.id] || []);
    if (inR(fp)) applyStandalone(c, 1);
    if (c.cancelled && c.cancelled_at && fp) { const cd = String(c.cancelled_at).slice(0, 10); if (inR(cd)) applyStandalone(c, -1); } });
  expenses.forEach(e => { if (inR(String(e.date).slice(0, 10))) rExp += (e.amount || 0); });
  payments.forEach(p => { if (inR(String(p.received_on).slice(0, 10))) { const a = nn(p.amount); rCash += a;
    if (p.travel_booking_id != null) cashT += a; else if (p.car_booking_id != null) cashC += a; } });
  return { travelCount: tc, carCount: cc, carLinked: cl, revenueGross: rG, netProfit: rN, expenses: rExp, cashIn: rCash, netAfter: rN - rExp,
    travelGross: tGross, travelCostExceptCar: tCec, travelCarCost: tCarCost, travelCommission: tComm, travelNet: tGross - tCec - tCarCost - tComm,
    carGross: cGross, carCommission: cComm, carToll: cToll, carDriver: cDrv, carNet: cGross - cComm - cToll - cDrv,
    recTravelCount: recT, recCarCount: recC, cashTravel: cashT, cashCar: cashC };
}

export function computeD(d, selMonth, range) {
  const travel = d.travel || [], car = d.car || [], cars = d.cars || [],
        drivers = d.drivers || [], users = d.users || [], payments = d.payments || [],
        expenses = d.expenses || [];
  const t = D0();

  // payment sums
  const paidT = {}, paidC = {};
  payments.forEach(p => {
    if (p.travel_booking_id) paidT[p.travel_booking_id] = (paidT[p.travel_booking_id]||0) + p.amount;
    if (p.car_booking_id)    paidC[p.car_booking_id]    = (paidC[p.car_booking_id]||0) + p.amount;
  });
  const driverById = {}; drivers.forEach(x => driverById[x.id] = x);
  const linkedCar = {}; car.forEach(c => { if (c.origin === 'travel' && c.travel_booking_id) linkedCar[c.travel_booking_id] = c; });
  const standalone = car.filter(c => c.origin === 'standalone');
  // cancelled bookings stay on record but leave the pot: excluded from every
  // pending / revenue / action / departure figure below (still shown in activity).
  const live = (b) => !b.cancelled;
  const travelLive = travel.filter(live);
  const standaloneLive = standalone.filter(live);

  const travelAmt = (b) => b.booking_amount || 0;
  // travel pot: travel_net = gross − cost_except_car − car_cost(entered) − commission
  const travelNet = (b) => travelAmt(b) - (b.cost_except_car||0) - (b.car_cost||0) - (b.commission||0);
  const carNet = (c) => { const a = carAmount(c); return a == null ? 0 : a - (c.commission||0) - (c.toll||0) - (c.driver_cost||0); };

  // ---- pending (all bookings with a known amount) ----
  let pendingTotal = 0, pendingCount = 0;
  travelLive.forEach(b => { const pend = travelAmt(b) - (paidT[b.id]||0); if (pend > 0) { pendingTotal += pend; pendingCount++; } });
  standaloneLive.forEach(c => { const a = carAmount(c); if (a == null) return; const pend = a - (paidC[c.id]||0); if (pend > 0) { pendingTotal += pend; pendingCount++; } });

  // ---- monthly revenue (last 6 months, in lakhs) ----
  // Cash-basis & collection-month, aligned with settlelib: a booking's gross+net is
  // recognised in the month it becomes FULLY PAID (travel net folds in its linked
  // car net → the car pot side), and a cancellation reverses it in ym(cancelled_at).
  const months = []; for (let i = 5; i >= 0; i--) { const dt = new Date(t.getFullYear(), t.getMonth()-i, 1); months.push({ key: dt.toISOString().slice(0,7), label: MON[dt.getMonth()] }); }
  const grossByMonth = {}, netByMonth = {}; months.forEach(m => { grossByMonth[m.key] = 0; netByMonth[m.key] = 0; });
  const bookDate = (b) => b.end_date || b.start_date || dpart(b.created_at);
  const payTList = {}, payCList = {};
  payments.forEach(p => { if (p.travel_booking_id != null) (payTList[p.travel_booking_id] = payTList[p.travel_booking_id] || []).push(p);
                          if (p.car_booking_id != null) (payCList[p.car_booking_id] = payCList[p.car_booking_id] || []).push(p); });
  const addRev = (k, g, n) => { if (k in grossByMonth) { grossByMonth[k] += g; netByMonth[k] += n; } };
  travel.forEach(b => {
    const fp = fullPaidMonth(travelAmt(b), bookDate(b), payTList[b.id] || []);
    const lc = linkedCar[b.id], g = travelAmt(b), n = travelNet(b) + (lc ? (carNet(lc) || 0) : 0);
    if (fp) addRev(fp, g, n);
    if (b.cancelled && b.cancelled_at && fp) addRev(ym(b.cancelled_at), -g, -n);  // reverse the refund
  });
  standalone.forEach(c => {
    const a = carAmount(c), fp = fullPaidMonth(a, bookDate(c), payCList[c.id] || []), g = a || 0, n = carNet(c) || 0;
    if (fp) addRev(fp, g, n);
    if (c.cancelled && c.cancelled_at && fp) addRev(ym(c.cancelled_at), -g, -n);
  });
  // the Monthly-revenue chart stays anchored to the current month (running data)
  const revGross = months.map(m => +(grossByMonth[m.key]/1e5).toFixed(2));
  const curKey = months[months.length-1].key;
  const revNet = +(netByMonth[curKey]/1e5).toFixed(2);

  // ---- weekly trend (last 8 weeks, by trip date: end_date→start_date, created_at fallback) ----
  const wb = (items) => { const counts = new Array(8).fill(0);
    items.forEach(it => { const ds = bookDate(it); if (!ds) return; const diff = Math.floor((t - new Date(ds))/864e5);
      if (diff < 0 || diff >= 56) return; const b = 7 - Math.floor(diff/7); if (b >= 0 && b < 8) counts[b]++; }); return counts; };
  const labels8 = []; for (let b = 0; b < 8; b++) { const ws = new Date(t); ws.setDate(ws.getDate()-7*(7-b)); labels8.push(fmtShort(ws)); }
  const trTravel = wb(travel), trCar = wb(car);

  // ---- top-4 cards: all scoped to one selectable month -------------------------
  // Counts are by TRIP date (end_date→start_date), revenue/net by collection-month
  // (same basis as the chart & settlements). A 6-month window ENDING at the selected
  // month feeds the sparklines; the delta is vs the previous month. The switcher
  // ranges from the earliest month with activity up to the current month (no future).
  const nowKey = t.toISOString().slice(0,7);
  let earliestKey = nowKey;
  const seenKey = (k) => { if (k && k < earliestKey) earliestKey = k; };
  travel.forEach(b => seenKey(ym(bookDate(b))));
  car.forEach(c => seenKey(ym(bookDate(c))));
  payments.forEach(p => seenKey(ym(p.received_on)));
  // clamp the requested month into [earliest, current]
  let selKey = (selMonth && /^\d{4}-\d{2}$/.test(selMonth)) ? selMonth : nowKey;
  if (selKey > nowKey) selKey = nowKey;
  if (selKey < earliestKey) selKey = earliestKey;
  const pWin = []; for (let i = 5; i >= 0; i--) pWin.push(ymAdd(selKey, -i));   // 6-month window, pWin[5] = selected, pWin[4] = previous
  const pwTravel = {}, pwCar = {}, pwCarLinked = {}, pwGross = {}, pwNet = {};
  pWin.forEach(k => { pwTravel[k] = 0; pwCar[k] = 0; pwCarLinked[k] = 0; pwGross[k] = 0; pwNet[k] = 0; });
  const inWin = (k) => k != null && (k in pwTravel);
  travel.forEach(b => { const k = ym(bookDate(b)); if (inWin(k)) pwTravel[k]++; });
  car.forEach(c => { const k = ym(bookDate(c)); if (inWin(k)) { pwCar[k]++; if (c.origin === 'travel') pwCarLinked[k]++; } });
  // revenue/net recognised in each window month (fully-paid collection month; cancellations reverse)
  travel.forEach(b => { const fp = fullPaidMonth(travelAmt(b), bookDate(b), payTList[b.id] || []);
    const lc = linkedCar[b.id], g = travelAmt(b), n = travelNet(b) + (lc ? (carNet(lc) || 0) : 0);
    if (inWin(fp)) { pwGross[fp] += g; pwNet[fp] += n; }
    if (b.cancelled && b.cancelled_at && fp) { const ck = ym(b.cancelled_at); if (inWin(ck)) { pwGross[ck] -= g; pwNet[ck] -= n; } } });
  standalone.forEach(c => { const a = carAmount(c), fp = fullPaidMonth(a, bookDate(c), payCList[c.id] || []), g = a || 0, n = carNet(c) || 0;
    if (inWin(fp)) { pwGross[fp] += g; pwNet[fp] += n; }
    if (c.cancelled && c.cancelled_at && fp) { const ck = ym(c.cancelled_at); if (inWin(ck)) { pwGross[ck] -= g; pwNet[ck] -= n; } } });
  // net after all overhead expenses (the Expenses screen): a monthly P&L figure —
  // this month's booking net minus every expense dated in the month (both pots, any
  // payer; same date-month basis the settlement engine reduces its pots on). Can be
  // negative (a loss month), which the tile shows in red rather than clamping to 0.
  const pwExp = {}; pWin.forEach(k => pwExp[k] = 0);
  expenses.forEach(e => { const k = ym(e.date); if (inWin(k)) pwExp[k] += (e.amount || 0); });
  const pwNetAfter = {}; pWin.forEach(k => pwNetAfter[k] = (pwNet[k] || 0) - (pwExp[k] || 0));
  // Cash collected — a pure collection-basis tile: every payment counted in the month it
  // was RECEIVED (received_on), matching the Payments screen exactly. Deliberately separate
  // from the recognition-basis revenue/net above (which book a booking's full value in the
  // month it is fully paid), so the two bases are never mixed inside one figure.
  const pwCash = {}; pWin.forEach(k => pwCash[k] = 0);
  payments.forEach(p => { const k = ym(p.received_on); if (inWin(k)) pwCash[k] += (p.amount || 0); });
  const selK = pWin[5], prvK = pWin[4];
  const selMonIdx = Number(selK.split('-')[1]) - 1;
  const numD = (cur, prv) => { const diff = cur - prv; return { delta: (diff>=0?'+':'') + diff, dir: diff>0?'up':diff<0?'down':'flat' }; };
  const pctD = (cur, prv) => { const p = prv > 0 ? Math.round((cur-prv)/prv*100) : (cur > 0 ? 100 : 0); return { delta: (p>=0?'+':'') + p + '%', dir: p>0?'up':p<0?'down':'flat' }; };
  // Absolute rupee change — for a figure that can be negative (net after expenses),
  // where a percentage is meaningless across a sign flip. A smaller loss reads as a
  // positive (green) delta, which is the honest signal.
  const moneyD = (cur, prv) => { const diff = Math.round((cur||0) - (prv||0)); return { delta: (diff > 0 ? '+' : '') + moneySigned(diff), dir: diff>0?'up':diff<0?'down':'flat' }; };
  const primes = [
    Object.assign({ ic:'travel', cls:'terra', label:'Travel bookings', det:'travel', value:String(pwTravel[selK]), sub: MON[selMonIdx]+' · trips', dlabel:'vs last month', series: pWin.map(k=>pwTravel[k]) }, numD(pwTravel[selK], pwTravel[prvK])),
    Object.assign({ ic:'car', cls:'sky', label:'Car bookings', det:'carb', value:String(pwCar[selK]), sub:'incl. '+pwCarLinked[selK]+' travel-linked', dlabel:'vs last month', series: pWin.map(k=>pwCar[k]) }, numD(pwCar[selK], pwCar[prvK])),
    Object.assign({ ic:'rev', cls:'gold', label:'Revenue', det:'revenue', value: moneyShort(pwGross[selK]), sub: MON[selMonIdx]+' · gross', dlabel:'vs last month', series: pWin.map(k=>+(pwGross[k]/1e5).toFixed(2)) }, pctD(pwGross[selK], pwGross[prvK])),
    Object.assign({ ic:'rev', cls:'olive', label:'Net profit', det:'net', value: moneyShort(pwNet[selK]), sub: MON[selMonIdx]+' · after trip costs', dlabel:'vs last month', series: pWin.map(k=>+(pwNet[k]/1e5).toFixed(2)) }, pctD(pwNet[selK], pwNet[prvK])),
    Object.assign({ ic:'rev', cls:'olive', label:'Net after expenses', det:'netexp', value: moneySigned(pwNetAfter[selK]), sub: MON[selMonIdx]+' · all-in', dlabel:'vs last month', neg: pwNetAfter[selK] < 0, series: pWin.map(k=>+(pwNetAfter[k]/1e5).toFixed(2)) }, moneyD(pwNetAfter[selK], pwNetAfter[prvK])),
    Object.assign({ ic:'pay', cls:'ink', label:'Cash collected', det:'cash', value: moneyShort(pwCash[selK]), sub: MON[selMonIdx]+' · received', dlabel:'vs last month', series: pWin.map(k=>+(pwCash[k]/1e5).toFixed(2)) }, pctD(pwCash[selK], pwCash[prvK])),
  ];
  const primeMonth = { sel: selK, label: MONF[selMonIdx] + ' ' + selK.split('-')[0], isCurrent: selK === nowKey,
    prev: selK > earliestKey ? ymAdd(selK, -1) : null, next: selK < nowKey ? ymAdd(selK, 1) : null, earliest: earliestKey, current: nowKey };

  // Optional custom date-range scope for the prime tiles. When a {from,to} range (ISO
  // dates) is given, the five figures are summed over that exact span instead of a month:
  // counts by trip date, revenue/net by the DATE each booking becomes fully paid, net-
  // after-expenses less expenses dated in the span (a cancellation reverses at its
  // cancelled_at date). No 6-month sparkline or vs-last-month delta applies to a span, so
  // these primes carry neither — buildPrimes hides both when they are absent.
  // All-time is just an unbounded range ({all:true} with sentinel from/to), so it reuses this
  // whole path — no sparkline/delta, like any range. The only difference is the tile sub-copy.
  let primeRange = null, rangePrimes = null;
  if (range && range.from && range.to) {
    const allT = !!range.all;
    // single source of truth for range recognition (shared with the Global Export summary)
    const f = computeRangeFinance({ travel, car, payments, expenses }, range.from, range.to);
    rangePrimes = [
      { ic:'travel', cls:'terra', label:'Travel bookings', det:'travel', value:String(f.travelCount), sub: allT?'trips · all time':'trips in range' },
      { ic:'car', cls:'sky', label:'Car bookings', det:'carb', value:String(f.carCount), sub:'incl. '+f.carLinked+' travel-linked' },
      { ic:'rev', cls:'gold', label:'Revenue', det:'revenue', value: moneyShort(f.revenueGross), sub: allT?'gross · all time':'gross · in range' },
      { ic:'rev', cls:'olive', label:'Net profit', det:'net', value: moneyShort(f.netProfit), sub:'after trip costs' },
      { ic:'rev', cls:'olive', label:'Net after expenses', det:'netexp', value: moneySigned(f.netAfter), sub:'all-in', neg: f.netAfter < 0 },
      { ic:'pay', cls:'ink', label:'Cash collected', det:'cash', value: moneyShort(f.cashIn), sub: allT?'received · all time':'received · in range' },
    ];
    primeRange = { from: range.from, to: range.to, all: allT };
  }

  // ---- stats ----
  const activeCars = cars.filter(c => c.active);
  const docSoon = activeCars.filter(c => DOCS.some(([f]) => { const n = days(c[f]); return n != null && n <= 30; })).length;
  const stats = [
    { ic:'fleet', cls:'olive', v:String(activeCars.length), l:'Fleet cars', h: cars.length+' in fleet' },
    { ic:'driver', cls:'terra', v:String(drivers.filter(x=>x.active).length), l:'Drivers', h: drivers.length+' total' },
    { ic:'partners', cls:'sky', v:String(users.filter(x=>x.active).length), l:'Partners', h:'revenue split' },
    { ic:'pay', cls:'ink', v: money(pendingTotal), l:'Pending', h: pendingCount+' bookings', money:true, id:'stat-pending' },
    { ic:'doc', cls:'ink', v:String(docSoon), l:'Docs expiring', h:'within 30 days', alert:true },
  ];

  // ---- action required ----
  const actions = []; let n = 0;
  // document expiries (cars)
  activeCars.forEach(c => DOCS.forEach(([f,lbl]) => { const dd = days(c[f]); if (dd != null && dd <= 30) {
    actions.push({ id:'ac'+(n++), cat:'document', sev: sevForDays(dd), ic:'doc', t: lbl+' — '+c.registration_no,
      s: [c.make,c.model].filter(Boolean).join(' ')+' · '+lbl.toLowerCase(), tag: expTag(dd), act:{ k:'link', l:'Upload renewal' } }); } }));
  // driver licence expiries
  drivers.filter(x=>x.active).forEach(dr => { const dd = days(dr.licence_expiry); if (dd != null && dd <= 30) {
    actions.push({ id:'ac'+(n++), cat:'document', sev: sevForDays(dd), ic:'driver', t:'Driver licence — '+dr.name,
      s:'Commercial licence renewal', tag: expTag(dd), act:{ k:'link', l:'Upload renewal' } }); } });
  // payments pending & past due
  travelLive.forEach(b => { const dd = days(b.end_date); if (dd != null && dd < 0) { const pend = travelAmt(b) - (paidT[b.id]||0);
    if (pend > 0) actions.push({ id:'ac'+(n++), cat:'payment', sev:'high', ic:'pay', t:'Payment pending — '+b.display_id,
      s:(b.customer_name||'Traveller')+' · ended '+b.end_date, tag: money(pend)+' left', act:{ k:'received', amt: pend, bt:'travel', bid: b.id } }); } });
  standaloneLive.forEach(c => { const dd = days(c.end_date); if (dd == null || dd >= 0) return;
    if (c.pricing_type === 'distance' && c.distance_km == null) {
      actions.push({ id:'ac'+(n++), cat:'distance', sev:'high', ic:'car', t:'Distance not entered — '+c.display_id,
        s:(c.route||c.duty_type||'Car booking')+' · distance pricing · ended '+c.end_date, tag:'Amount pending', act:{ k:'distance', bid: c.id } });
    } else { const a = carAmount(c); const pend = (a||0) - (paidC[c.id]||0);
      if (pend > 0) actions.push({ id:'ac'+(n++), cat:'payment', sev:'high', ic:'pay', t:'Payment pending — '+c.display_id,
        s:(c.route||c.duty_type||'Car booking')+' · ended '+c.end_date, tag: money(pend)+' left', act:{ k:'received', amt: pend, bt:'car', bid: c.id } }); } });
  // upcoming car bookings with no driver
  standaloneLive.forEach(c => { const dd = days(c.start_date); if (dd != null && dd >= 0 && !c.driver_id) {
    actions.push({ id:'ac'+(n++), cat:'fleet', sev:'med', ic:'driver', t:'No driver assigned — '+c.display_id,
      s:(c.route||c.duty_type||'')+' · departs '+(c.start_date||'soon'), tag:'Unassigned', act:{ k:'link', l:'Assign driver' } }); } });
  const sevRank = { high:0, med:1, low:2 };
  actions.sort((a,b) => sevRank[a.sev]-sevRank[b.sev]);

  const allFilters = [{k:'all',l:'All'},{k:'document',l:'Documents'},{k:'payment',l:'Payments'},{k:'distance',l:'Distance'},{k:'fleet',l:'Fleet'}];
  const filters = allFilters.filter(f => f.k === 'all' || actions.some(a => a.cat === f.k));

  // ---- recent activity (latest 5 bookings) ----
  const actRows = [];
  travel.forEach(b => actRows.push({ _ts: b.created_at, ref: b.display_id, type:'Travel', who: b.customer_name || '—',
    detail: b.itinerary || '', amount: travelAmt(b), paid: paidT[b.id]||0, end: b.end_date, cancelled: b.cancelled }));
  standalone.forEach(c => actRows.push({ _ts: c.created_at, ref: c.display_id, type:'Car', who: c.route || c.duty_type || 'Car hire',
    detail: [c.duty_type, c.route].filter(Boolean).join(' · '), amount: carAmount(c), paid: paidC[c.id]||0, end: c.end_date, cancelled: c.cancelled }));
  actRows.sort((a,b) => String(b._ts).localeCompare(String(a._ts)));
  const activity = actRows.slice(0,5).map(r => {
    let badge, bl;
    if (r.cancelled) { badge = 'done'; bl = 'Cancelled'; }
    else if (r.amount == null) { badge = 'wait'; bl = 'Dist pending'; }
    else { const pend = r.amount - r.paid;
      if (pend <= 0) { badge = 'ok'; bl = 'Paid'; }
      else if (days(r.end) != null && days(r.end) < 0) { badge = 'due'; bl = money(pend) + ' due'; }
      else { badge = 'wait'; bl = 'Confirmed'; } }
    return { ref: r.ref, type: r.type, who: r.who, detail: r.detail, amt: r.amount == null ? '—' : money(r.amount), badge, bl, when: rel(r._ts) };
  });

  // ---- upcoming departures (next 4 by start_date) ----
  const dep = [];
  travelLive.forEach(b => { if (days(b.start_date) != null && days(b.start_date) >= 0) { const drv = linkedCar[b.id] && driverById[linkedCar[b.id].driver_id];
    dep.push({ _d: b.start_date, place: b.itinerary || 'Trip', guests: (b.customer_name||'Guest') + (b.pax?' +'+b.pax:'') + (drv?' · driver '+drv.name:''), hasDriver: !!drv }); } });
  standaloneLive.forEach(c => { if (days(c.start_date) != null && days(c.start_date) >= 0) { const drv = driverById[c.driver_id];
    dep.push({ _d: c.start_date, place: c.route || c.duty_type || 'Car', guests: drv ? 'driver '+drv.name : 'no driver yet', hasDriver: !!drv }); } });
  dep.sort((a,b) => String(a._d).localeCompare(String(b._d)));
  const departures = dep.slice(0,4).map(x => { const dt = new Date(String(x._d).slice(0,10));
    return { d: String(dt.getDate()), m: DOW[dt.getDay()], place: x.place, guests: x.guests, stat: x.hasDriver?'ok':'due', sl: x.hasDriver?'Ready':'Needs driver' }; });

  return { primes: rangePrimes || primes, primeMonth, primeRange, stats, trend:{ labels: labels8, travel: trTravel, car: trCar },
    revenue:{ labels: months.map(m=>m.label), gross: revGross, net: revNet },
    actions, filters, activity, departures,
    _pendingTotal: pendingTotal, _pendingCount: pendingCount,
    _lede: { items: actions.length, pendingTotal, pendingCount } };
}
