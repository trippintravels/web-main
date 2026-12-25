// Unit tests for the pure settlement engine. Covers the money primitives
// (carAmount/carNet/travelNet), collection-month recognition (fullPaidMonth),
// the rotating-residual split (distribute), the per-pot running-balance carry-forward
// (rollForward/stepPot), the reimbursement waterfall (positive-overflow, all-or-nothing,
// FIFO), and an end-to-end computeSettlement with the reconciliation invariant
// (Σ partner totals ≡ travelDist + carDist + reimburse-paid).
import { describe, expect, test } from 'vitest';
import {
  carAmount, carNet, travelNet, fullPaidMonth, fullPaidDate, distribute, rollForward, stepPot, computeSettlement,
} from '@/lib/settlelib.js';

describe('fullPaidDate', () => {
  test('returns the exact date the cumulative payments first reach gross', () => {
    const pays = [
      { amount: 4000, received_on: '2026-10-05' },
      { amount: 6000, received_on: '2026-11-03' },   // crosses 10000 here
    ];
    expect(fullPaidDate(10000, '2026-10-01', pays)).toBe('2026-11-03');
  });
  test('is null while still part-paid', () => {
    expect(fullPaidDate(10000, '2026-10-01', [{ amount: 4000, received_on: '2026-10-05' }])).toBe(null);
  });
  test('a zero-gross booking is recognised on its booking date', () => {
    expect(fullPaidDate(0, '2026-10-01', [])).toBe('2026-10-01');
  });
  test('null gross (unknown fare) is null', () => {
    expect(fullPaidDate(null, '2026-10-01', [])).toBe(null);
  });
});

describe('carAmount', () => {
  test('flat pricing returns the flat fare', () => {
    expect(carAmount({ pricing_type: 'flat', flat_fare: 5000 })).toBe(5000);
  });
  test('flat with no fare is 0', () => {
    expect(carAmount({ pricing_type: 'flat' })).toBe(0);
  });
  test('distance pricing = base + km*rate', () => {
    expect(carAmount({ pricing_type: 'distance', base_fare: 1000, per_km_rate: 10, distance_km: 50 })).toBe(1500);
  });
  test('distance with no km is pending (null)', () => {
    expect(carAmount({ pricing_type: 'distance', base_fare: 1000, per_km_rate: 10, distance_km: null })).toBeNull();
  });
  test('null booking is null', () => {
    expect(carAmount(null)).toBeNull();
  });
});

describe('carNet / travelNet', () => {
  test('carNet = amount − commission − toll − driver_cost', () => {
    expect(carNet({ pricing_type: 'flat', flat_fare: 5000, commission: 500, toll: 200, driver_cost: 300 })).toBe(4000);
  });
  test('carNet is null when the amount is pending', () => {
    expect(carNet({ pricing_type: 'distance', base_fare: 1000, per_km_rate: 10, distance_km: null })).toBeNull();
  });
  test('travelNet = gross − cost_except_car − car_cost − commission', () => {
    expect(travelNet({ booking_amount: 10000, cost_except_car: 2000, car_cost: 1000, commission: 500 })).toBe(6500);
  });
});

describe('fullPaidMonth', () => {
  test('unknown gross is null', () => {
    expect(fullPaidMonth(null, '2026-03-01', [])).toBeNull();
  });
  test('zero or negative gross recognises at the booking date', () => {
    expect(fullPaidMonth(0, '2026-03-05', [])).toBe('2026-03');
  });
  test('recognises in the month the cumulative payments first reach gross', () => {
    const pays = [{ amount: 400, received_on: '2026-02-01' }, { amount: 600, received_on: '2026-03-15' }];
    expect(fullPaidMonth(1000, '2026-01-01', pays)).toBe('2026-03');
  });
  test('sorts payments by received_on before accumulating', () => {
    const pays = [{ amount: 600, received_on: '2026-03-15' }, { amount: 400, received_on: '2026-02-01' }];
    expect(fullPaidMonth(1000, '2026-01-01', pays)).toBe('2026-03');
  });
  test('not fully paid is null', () => {
    expect(fullPaidMonth(1000, '2026-01-01', [{ amount: 400, received_on: '2026-02-01' }])).toBeNull();
  });
});

describe('distribute (rotating-residual integer split)', () => {
  test('splits evenly when it divides', () => {
    expect(distribute(8000, [1, 2], 0)).toEqual({ 1: 4000, 2: 4000 });
  });
  test('gives the residual rupee to the seeded member first', () => {
    expect(distribute(10, [1, 2, 3], 0)).toEqual({ 1: 4, 2: 3, 3: 3 });
    expect(distribute(10, [1, 2, 3], 1)).toEqual({ 1: 3, 2: 4, 3: 3 });
  });
  test('splits a negative amount by floor division (for a carried loss)', () => {
    const out = distribute(-4, [1, 2, 3], 0);
    expect(out).toEqual({ 1: -1, 2: -1, 3: -2 });
    expect(out[1] + out[2] + out[3]).toBe(-4);
  });
  test('no members yields an empty map', () => {
    expect(distribute(5, [], 0)).toEqual({});
  });
});

// ---- end-to-end scenarios ----

// One travel booking (net 8000), fully paid in March, split 2 ways. No car, no expenses.
const baseTravel = () => ({
  versions: [
    { stream: 'travel', effective_from: '2026-01-01', members: [{ user_id: 1 }, { user_id: 2 }] },
    { stream: 'car', effective_from: '2026-01-01', members: [{ user_id: 1 }, { user_id: 2 }] },
  ],
  users: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }],
  travel: [{
    id: 1, display_id: 'T1', booking_amount: 10000, cost_except_car: 2000, car_cost: 0, commission: 0,
    start_date: '2026-03-01', end_date: '2026-03-05', customer_name: 'Guest', car_included: 0,
  }],
  car: [],
  payments: [{ travel_booking_id: 1, amount: 10000, received_on: '2026-03-10' }],
  expenses: [],
  settlements: [],
});

const sum = (partners, key) => partners.reduce((s, p) => s + p[key], 0);

describe('computeSettlement', () => {
  test('recognises a fully-paid travel booking and splits its net equally', () => {
    const r = computeSettlement(baseTravel(), '2026-03');
    expect(r.month).toBe('2026-03');
    expect(r.pools.travelNet).toBe(8000);
    expect(r.pools.travelDist).toBe(8000);
    expect(r.pools.carDist).toBe(0);
    const p1 = r.partners.find((p) => p.user_id === 1);
    const p2 = r.partners.find((p) => p.user_id === 2);
    expect(p1.travel).toBe(4000);
    expect(p2.travel).toBe(4000);
    expect(p1.total).toBe(4000);
  });

  test('reconciliation holds: Σ partner totals ≡ travelDist + carDist + reimburse', () => {
    const r = computeSettlement(baseTravel(), '2026-03');
    expect(sum(r.partners, 'total')).toBe(r.pools.travelDist + r.pools.carDist + r.pools.reimburse);
  });

  test('a partner-paid expense reduces the pot and is reimbursed in full', () => {
    const data = baseTravel();
    data.expenses = [{ id: 7, date: '2026-03-15', amount: 1000, reason: 'Oil Refill', category: 'agency', paid_by_user_id: 1 }];
    const r = computeSettlement(data, '2026-03');
    // pot drops by 1000 (8000 → 7000 distributable), payer reimbursed 1000
    expect(r.pools.travelDist).toBe(7000);
    expect(r.pools.reimburse).toBe(1000);
    const p1 = r.partners.find((p) => p.user_id === 1);
    const p2 = r.partners.find((p) => p.user_id === 2);
    expect(p1.reimburse).toBe(1000);
    expect(p1.total).toBe(4500); // 3500 travel + 1000 reimburse
    expect(p2.total).toBe(3500); // 3500 travel, no reimburse
    expect(sum(r.partners, 'total')).toBe(r.pools.travelDist + r.pools.carDist + r.pools.reimburse);
  });
});

describe('negative-month carry-forward', () => {
  // February: a 5000 travel expense paid from the pot (no reimbursement), no bookings
  // → travel pot nets −5000, which must carry into March's travel pot.
  const withFebLoss = () => {
    const data = baseTravel();
    data.expenses = [{ id: 9, date: '2026-02-10', amount: 5000, reason: 'Miscellaneous', category: 'agency', paid_by_user_id: null }];
    return data;
  };

  test('rollForward carries the prior pot loss forward as a negative balance (travel only)', () => {
    const st = rollForward(withFebLoss(), '2026-03');
    expect(st.travel.balance).toBe(-5000);
    expect(st.travel.pending).toEqual([]);
    expect(st.car.balance).toBe(0);
  });

  test('computeSettlement nets the carry-in before splitting, and nothing carries out', () => {
    const r = computeSettlement(withFebLoss(), '2026-03');
    expect(r.pools.carryInTravel).toBe(-5000);
    expect(r.pools.travelDist).toBe(3000); // 8000 net − 5000 carried loss
    expect(r.pools.carryOutTravel).toBe(0);
    const p1 = r.partners.find((p) => p.user_id === 1);
    expect(p1.travel).toBe(1500);
    expect(sum(r.partners, 'total')).toBe(r.pools.travelDist + r.pools.carDist + r.pools.reimburse);
  });
});

describe('stepPot (per-pot monthly waterfall)', () => {
  const claim = (amount, payer, date, id) => ({ amount, payer, date, id, stream: 'travel' });
  const empty = { balance: 0, pending: [] };

  test('an affordable claim is paid in full, the rest distributed, nothing carries', () => {
    const r = stepPot(empty, 8000, 0, [claim(1000, 1, '2026-03-05', 7)]);
    expect(r.paid).toEqual([claim(1000, 1, '2026-03-05', 7)]);
    expect(r.dist).toBe(7000);
    expect(r.balanceOut).toBe(0);
    expect(r.pending).toEqual([]);
  });

  test('a claim larger than the balance is NOT paid, and the positive balance is reserved', () => {
    const r = stepPot(empty, 2000, 0, [claim(5000, 1, '2026-03-05', 7)]);
    expect(r.paid).toEqual([]);
    expect(r.dist).toBe(0);          // profit withheld while the claim waits
    expect(r.balanceOut).toBe(2000); // reserved toward the 5000 claim
    expect(r.pending).toHaveLength(1);
  });

  test('all-or-nothing + FIFO blocking: a newer small claim waits behind an older large one', () => {
    const r = stepPot(empty, 2000, 0, [
      claim(5000, 1, '2026-03-02', 7),   // older, unaffordable → blocks
      claim(1000, 2, '2026-03-20', 8),   // newer, affordable alone, but blocked behind #7
    ]);
    expect(r.paid).toEqual([]);
    expect(r.dist).toBe(0);
    expect(r.balanceOut).toBe(2000);
    expect(r.pending.map((c) => c.id)).toEqual([7, 8]);
  });

  test('pot-paid loss carries as a negative balance (no claims)', () => {
    const r = stepPot(empty, 0, 5000, []);
    expect(r.dist).toBe(0);
    expect(r.balanceOut).toBe(-5000);
    expect(r.pending).toEqual([]);
  });
});

describe('reimbursement waterfall (end-to-end, positive-overflow)', () => {
  // Travel pot = {1, 2}. Each month a 2,000-net travel booking is fully paid; partner 1
  // fronted a 5,000 agency expense in January. 2,000 < 5,000, so it defers and the positive
  // balance is RESERVED, accumulating 2,000 → 4,000 → 6,000, until March can cover it.
  const data = () => ({
    versions: [
      { stream: 'travel', effective_from: '2026-01-01', members: [{ user_id: 1 }, { user_id: 2 }] },
      { stream: 'car', effective_from: '2026-01-01', members: [{ user_id: 1 }, { user_id: 2 }] },
    ],
    users: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }],
    travel: [
      { id: 1, display_id: 'T1', booking_amount: 2000, cost_except_car: 0, car_cost: 0, commission: 0, start_date: '2026-01-04', end_date: '2026-01-05', customer_name: 'G1' },
      { id: 2, display_id: 'T2', booking_amount: 2000, cost_except_car: 0, car_cost: 0, commission: 0, start_date: '2026-02-04', end_date: '2026-02-05', customer_name: 'G2' },
      { id: 3, display_id: 'T3', booking_amount: 2000, cost_except_car: 0, car_cost: 0, commission: 0, start_date: '2026-03-04', end_date: '2026-03-05', customer_name: 'G3' },
    ],
    car: [],
    payments: [
      { travel_booking_id: 1, amount: 2000, received_on: '2026-01-10' },
      { travel_booking_id: 2, amount: 2000, received_on: '2026-02-10' },
      { travel_booking_id: 3, amount: 2000, received_on: '2026-03-10' },
    ],
    expenses: [{ id: 9, date: '2026-01-15', amount: 5000, reason: 'Tax', category: 'agency', paid_by_user_id: 1 }],
    settlements: [],
  });

  test('January: claim unaffordable → ₹0 distributed, no reimbursement, 2,000 reserved', () => {
    const r = computeSettlement(data(), '2026-01');
    expect(r.pools.travelDist).toBe(0);
    expect(r.pools.reimburse).toBe(0);
    expect(r.pools.reservedTravel).toBe(2000);
    expect(r.pools.reimburseDeferredTravel).toBe(5000);
    expect(sum(r.partners, 'total')).toBe(0);
  });

  test('February: still short → positive balance accumulates to 4,000, still reserved', () => {
    const r = computeSettlement(data(), '2026-02');
    expect(r.pools.balanceInTravel).toBe(2000);
    expect(r.pools.travelDist).toBe(0);
    expect(r.pools.reimburse).toBe(0);
    expect(r.pools.reservedTravel).toBe(4000);
  });

  test('March: balance reaches 6,000 → pay the 5,000 claim, split the remaining 1,000', () => {
    const r = computeSettlement(data(), '2026-03');
    expect(r.pools.balanceInTravel).toBe(4000);
    expect(r.pools.reimburse).toBe(5000);
    expect(r.pools.travelDist).toBe(1000);
    expect(r.pools.reimburseDeferredTravel).toBe(0);
    const p1 = r.partners.find((p) => p.user_id === 1);
    const p2 = r.partners.find((p) => p.user_id === 2);
    expect(p1.reimburse).toBe(5000);
    expect(p1.total).toBe(5500); // 500 profit + 5000 reimbursement
    expect(p2.total).toBe(500);
    expect(sum(r.partners, 'total')).toBe(r.pools.travelDist + r.pools.carDist + r.pools.reimburse);
  });

  test('an immediately-affordable claim still behaves exactly as before (paid in full that month)', () => {
    const d = data();
    d.travel = [{ id: 1, display_id: 'T1', booking_amount: 8000, cost_except_car: 0, car_cost: 0, commission: 0, start_date: '2026-01-04', end_date: '2026-01-05', customer_name: 'G1' }];
    d.payments = [{ travel_booking_id: 1, amount: 8000, received_on: '2026-01-10' }];
    const r = computeSettlement(d, '2026-01');
    expect(r.pools.travelDist).toBe(3000); // 8000 − 5000 expense
    expect(r.pools.reimburse).toBe(5000);
    expect(r.pools.reimburseDeferredTravel).toBe(0);
    const p1 = r.partners.find((p) => p.user_id === 1);
    expect(p1.total).toBe(6500); // 1500 profit + 5000 reimbursement
    expect(sum(r.partners, 'total')).toBe(r.pools.travelDist + r.pools.carDist + r.pools.reimburse);
  });
});

describe('blockers are attributed to the month the trip ended', () => {
  // A travel trip that ended 10 Feb 2026 and is only part-paid (never fully paid) — it
  // should surface as a blocker from February onward, not in January, tagged sinceMonth Feb.
  const data = () => ({
    versions: [
      { stream: 'travel', effective_from: '2026-01-01', members: [{ user_id: 1 }] },
      { stream: 'car', effective_from: '2026-01-01', members: [{ user_id: 1 }] },
    ],
    users: [{ id: 1, name: 'A' }],
    travel: [{ id: 1, display_id: 'T1', booking_amount: 5000, cost_except_car: 0, car_cost: 0, commission: 0, start_date: '2026-02-01', end_date: '2026-02-10', customer_name: 'G' }],
    car: [],
    payments: [{ travel_booking_id: 1, amount: 1000, received_on: '2026-02-12' }],
    expenses: [],
    settlements: [],
  });
  const unrecRefs = (m) => computeSettlement(data(), m).blockers.filter(b => b.kind === 'unrecognized').map(b => b.ref);

  test('not shown before the trip ended', () => {
    expect(unrecRefs('2026-01')).toEqual([]);
  });
  test('shown from the end month, tagged with sinceMonth', () => {
    const b = computeSettlement(data(), '2026-02').blockers.find(x => x.ref === 'T1');
    expect(b).toBeTruthy();
    expect(b.sinceMonth).toBe('2026-02');
  });
  test('still shown (carried over) in later months', () => {
    expect(unrecRefs('2026-03')).toContain('T1');
  });
});
