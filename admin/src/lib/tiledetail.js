// Pure detail builder for the dashboard prime tiles. Given the raw data, the active
// scope (a month or a custom {from,to} range) and which tile was clicked, it returns the
// structured breakdown the drawer renders — mirroring dashlib's recognition exactly so the
// totals match the tile:
//   • counts (travel / carb)  → the bookings whose TRIP date falls in scope (cancelled too).
//   • money  (revenue/net)    → bookings fully PAID in scope (+), cancellations in scope (−).
//   • netexp                  → the net breakdown, then the expenses dated in scope.
//   • cash                    → every payment RECEIVED in scope (pure collection basis).
// No DOM, no network — unit-tested on its own.
import { fullPaidMonth, fullPaidDate, travelNet, carNet, carAmount } from '@/lib/settlelib.js';
import { formatHouse } from '@/lib/datefmt.js';

const ym = (d) => (d ? String(d).slice(0, 7) : null);
const bookDate = (b) => b.end_date || b.start_date || (b.created_at ? String(b.created_at).slice(0, 10) : null);
const travelAmt = (b) => b.booking_amount || 0;
const fmtRange = (a, b) => (a || b) ? (formatHouse(a) + (b && b !== a ? ' – ' + formatHouse(b) : '')) : '';

export function tileDetail(data, scope, which) {
  const travel = data.travel || [], car = data.car || [], cars = data.cars || [],
        drivers = data.drivers || [], payments = data.payments || [], expenses = data.expenses || [];

  // scope predicates — a month ('YYYY-MM') or an inclusive {from,to} day range.
  const isRange = !!(scope && scope.from && scope.to);
  const tripIn = (b) => {
    const d = bookDate(b); if (d == null) return false;
    return isRange ? (d >= scope.from && d <= scope.to) : ym(d) === scope.month;
  };
  const recog = (gross, date, pays) => {
    if (isRange) { const fp = fullPaidDate(gross, date, pays); return { fp, here: fp != null && fp >= scope.from && fp <= scope.to }; }
    const fp = fullPaidMonth(gross, date, pays); return { fp, here: fp === scope.month };
  };
  const cancelIn = (b) => {
    if (!b.cancelled || !b.cancelled_at) return false;
    const d = String(b.cancelled_at).slice(0, 10);
    return isRange ? (d >= scope.from && d <= scope.to) : ym(d) === scope.month;
  };
  const expIn = (e) => {
    const d = String(e.date).slice(0, 10);
    return isRange ? (d >= scope.from && d <= scope.to) : ym(d) === scope.month;
  };

  // lookups for car / driver names
  const carById = {}; cars.forEach((c) => { carById[c.id] = c; });
  const drvById = {}; drivers.forEach((d) => { drvById[d.id] = d; });
  const carLabel = (cb) => {
    const c = carById[cb.car_id]; if (!c) return 'Car';
    return [c.make, c.model].filter(Boolean).join(' ') || c.registration_no || 'Car';
  };

  // ---- count tiles: list bookings by trip date (cancelled included, badged) ----
  if (which === 'travel') {
    const rows = travel.filter(tripIn).map((b) => ({
      id: b.display_id, who: b.customer_name || 'Guest',
      sub: fmtRange(b.start_date, b.end_date) + (b.pax ? ' · ' + b.pax + ' pax' : ''),
      amount: travelAmt(b), cancelled: !!b.cancelled,
    }));
    return { kind: 'list', which, noun: 'travel bookings', count: rows.length, rows };
  }
  if (which === 'carb') {
    const rows = car.filter(tripIn).map((cb) => {
      const c = carById[cb.car_id], drv = drvById[cb.driver_id];
      return {
        id: cb.origin === 'travel' ? 'Travel ' + cb.display_id : cb.display_id,
        who: carLabel(cb),
        sub: [c && c.registration_no, fmtRange(cb.start_date, cb.end_date), drv ? 'driver ' + drv.name : null].filter(Boolean).join(' · '),
        amount: carAmount(cb), cancelled: !!cb.cancelled,
      };
    });
    return { kind: 'list', which, noun: 'car bookings', count: rows.length, rows };
  }

  // ---- cash collected: every payment by the date it was RECEIVED (collection basis) ----
  if (which === 'cash') {
    const inScopeDate = (ds) => {
      ds = String(ds || '').slice(0, 10); if (!ds) return false;
      return isRange ? (ds >= scope.from && ds <= scope.to) : ym(ds) === scope.month;
    };
    const tById = {}; travel.forEach((b) => { tById[b.id] = b; });
    const cbById = {}; car.forEach((c) => { cbById[c.id] = c; });
    const rows = payments
      .filter((p) => inScopeDate(p.received_on))
      .sort((a, b) => String(a.received_on).localeCompare(String(b.received_on)))
      .map((p) => {
        let id = '—', who = 'Payment';
        if (p.travel_booking_id != null && tById[p.travel_booking_id]) {
          const b = tById[p.travel_booking_id]; id = b.display_id; who = b.customer_name || 'Guest';
        } else if (p.car_booking_id != null && cbById[p.car_booking_id]) {
          const cb = cbById[p.car_booking_id]; id = cb.origin === 'travel' ? 'Travel ' + cb.display_id : cb.display_id; who = carLabel(cb);
        }
        return { id, who, sub: 'received ' + formatHouse(p.received_on) + (p.note ? ' · ' + p.note : ''), amount: p.amount || 0 };
      });
    return { kind: 'cash', which, count: rows.length, total: rows.reduce((s, r) => s + r.amount, 0),
      formula: 'Every payment received in this period \u2014 matches the Payments screen.', rows };
  }

  // ---- money tiles: contributions recognised in scope (+ paid, − cancelled) ----
  const payT = {}, payC = {};
  payments.forEach((p) => {
    if (p.travel_booking_id) (payT[p.travel_booking_id] = payT[p.travel_booking_id] || []).push(p);
    if (p.car_booking_id) (payC[p.car_booking_id] = payC[p.car_booking_id] || []).push(p);
  });
  const linkedCar = {}; car.forEach((c) => { if (c.origin === 'travel' && c.travel_booking_id) linkedCar[c.travel_booking_id] = c; });
  const standalone = car.filter((c) => c.origin === 'standalone');

  const lines = [];
  travel.forEach((b) => {
    const pays = payT[b.id] || [], g = travelAmt(b), lc = linkedCar[b.id], n = travelNet(b) + (lc ? (carNet(lc) || 0) : 0);
    const { fp, here } = recog(g, bookDate(b), pays);
    if (here) lines.push({ id: b.display_id, who: b.customer_name || 'Guest', sub: fmtRange(b.start_date, b.end_date) + (lc ? ' · incl. car' : ''), gross: g, net: n, sign: 1 });
    if (fp != null && cancelIn(b)) lines.push({ id: b.display_id, who: b.customer_name || 'Guest', sub: 'cancelled ' + formatHouse(b.cancelled_at), gross: -g, net: -n, sign: -1 });
  });
  standalone.forEach((cb) => {
    const pays = payC[cb.id] || [], a = carAmount(cb), g = a || 0, n = carNet(cb) || 0;
    const { fp, here } = recog(a, bookDate(cb), pays);
    if (here) lines.push({ id: cb.display_id, who: carLabel(cb), sub: fmtRange(cb.start_date, cb.end_date), gross: g, net: n, sign: 1 });
    if (fp != null && cancelIn(cb)) lines.push({ id: cb.display_id, who: carLabel(cb), sub: 'cancelled ' + formatHouse(cb.cancelled_at), gross: -g, net: -n, sign: -1 });
  });

  if (which === 'revenue') {
    return { kind: 'money', which, total: lines.reduce((s, l) => s + l.gross, 0),
      formula: 'Gross of every booking fully paid in this period.',
      rows: lines.map((l) => ({ id: l.id, who: l.who, sub: l.sub, amount: l.gross, sign: l.sign })) };
  }
  if (which === 'net') {
    return { kind: 'money', which, total: lines.reduce((s, l) => s + l.net, 0),
      formula: 'Each paid booking\u2019s net after its own trip costs (a travel booking folds in its fleet car).',
      rows: lines.map((l) => ({ id: l.id, who: l.who, sub: l.sub, amount: l.net, sign: l.sign })) };
  }
  // netexp
  const netSubtotal = lines.reduce((s, l) => s + l.net, 0);
  const exp = expenses.filter(expIn).map((e) => ({
    id: e.display_id || 'Expense',
    who: (e.reason || 'Expense') + ' · ' + (e.category === 'car' ? 'Car' : 'Travel'),
    sub: formatHouse(e.date), amount: -(e.amount || 0),
  }));
  return { kind: 'money', which, total: netSubtotal + exp.reduce((s, e) => s + e.amount, 0),
    netSubtotal, formula: 'Net after trip costs, minus every expense dated in this period.',
    rows: lines.map((l) => ({ id: l.id, who: l.who, sub: l.sub, amount: l.net, sign: l.sign })),
    expenses: exp };
}
