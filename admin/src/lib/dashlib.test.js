// Unit tests for the dashboard's pure data layer. computeD leans on the system
// clock (today drives the month windows), so the clock-dependent cases pin it with
// fake timers; the pending math is clock-independent and tested directly.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { computeD } from '@/lib/dashlib.js';

describe('computeD shape', () => {
  test('empty data produces a well-formed D without throwing', () => {
    const D = computeD({});
    expect(D.primes).toHaveLength(5);
    expect(D.stats).toHaveLength(5);
    expect(D.trend.labels).toHaveLength(8);
    expect(Array.isArray(D.actions)).toBe(true);
    expect(Array.isArray(D.activity)).toBe(true);
    expect(D._pendingTotal).toBe(0);
    expect(D._pendingCount).toBe(0);
  });
});

describe('pending (clock-independent)', () => {
  test('sums only live bookings with an outstanding balance', () => {
    const data = {
      travel: [
        { id: 1, display_id: 'T1', booking_amount: 10000, start_date: '2026-03-01', end_date: '2026-03-05' },
        { id: 2, display_id: 'T2', booking_amount: 5000, start_date: '2026-03-01', end_date: '2026-03-05', cancelled: 1 },
      ],
      car: [
        { id: 3, display_id: 'C1', origin: 'standalone', pricing_type: 'flat', flat_fare: 2000, start_date: '2026-03-01', end_date: '2026-03-05' },
      ],
      payments: [
        { travel_booking_id: 1, amount: 4000, received_on: '2026-03-02' }, // T1 still owes 6000
        { car_booking_id: 3, amount: 2000, received_on: '2026-03-06' },    // C1 fully paid
      ],
    };
    const D = computeD(data);
    expect(D._pendingTotal).toBe(6000); // only T1's balance; T2 cancelled, C1 settled
    expect(D._pendingCount).toBe(1);
  });
});

describe('collection-month recognition in the month primes', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 15)); }); // 15 Dec 2026, local
  afterEach(() => { vi.useRealTimers(); });

  test('a travel booking fully paid in the selected month shows in revenue, net and count', () => {
    const data = {
      travel: [{
        id: 1, display_id: 'T1', booking_amount: 10000, cost_except_car: 2000, car_cost: 0, commission: 0,
        start_date: '2026-11-20', end_date: '2026-11-25',
      }],
      payments: [{ travel_booking_id: 1, amount: 10000, received_on: '2026-11-20' }],
    };
    const D = computeD(data, '2026-11');
    expect(D.primeMonth.sel).toBe('2026-11');
    expect(D.primeMonth.isCurrent).toBe(false);
    expect(D.primes[0].label).toBe('Travel bookings');
    expect(D.primes[0].value).toBe('1');            // counted by trip date (end_date)
    expect(D.primes[2].label).toBe('Revenue');
    expect(D.primes[2].value).toBe('₹10,000');      // gross recognised in Nov
    expect(D.primes[3].label).toBe('Net profit');
    expect(D.primes[3].value).toBe('₹8,000');       // 10000 − 2000
    expect(D.primes[4].label).toBe('Net after expenses');
    expect(D.primes[4].value).toBe('₹8,000');       // no expenses this month → same as net
    expect(D.primes[4].neg).toBe(false);
  });

  test('net after expenses subtracts the month\'s overhead expenses and can go negative', () => {
    const data = {
      travel: [{
        id: 1, display_id: 'T1', booking_amount: 10000, cost_except_car: 2000, car_cost: 0, commission: 0,
        start_date: '2026-11-20', end_date: '2026-11-25',
      }],
      payments: [{ travel_booking_id: 1, amount: 10000, received_on: '2026-11-20' }],
      // two expenses dated in Nov: one car, one travel — both reduce the P&L regardless of payer
      expenses: [
        { id: 1, date: '2026-11-10', amount: 3000, category: 'car', paid_by_user_id: null },
        { id: 2, date: '2026-11-12', amount: 9000, category: 'agency', paid_by_user_id: 1 },
      ],
    };
    const D = computeD(data, '2026-11');
    expect(D.primes[3].value).toBe('₹8,000');        // net, unchanged (before overheads)
    expect(D.primes[4].label).toBe('Net after expenses');
    expect(D.primes[4].value).toBe('−₹4,000');       // 8000 − 3000 − 9000, real minus sign
    expect(D.primes[4].neg).toBe(true);
    // the delta is an absolute rupee change, not a percentage: Oct had nothing, so
    // this month is −4,000 vs 0 → a −₹4,000 move, flagged down.
    expect(D.primes[4].delta).toBe('−₹4,000');
    expect(D.primes[4].dir).toBe('down');
  });

  test('net-after-expenses delta reads a smaller loss as a positive (green) move', () => {
    const data = {
      // a bare payment just pins the switcher's range back to Oct (the range is built
      // from booking/payment activity, not expenses) — it carries no booking id, so it
      // adds no revenue or net.
      payments: [{ received_on: '2026-10-01', amount: 0 }],
      // Oct: a ₹20,000 car expense, no income → net after expenses = −20,000
      // Nov: a ₹5,000 car expense, no income  → net after expenses = −5,000 (less loss)
      expenses: [
        { id: 1, date: '2026-10-10', amount: 20000, category: 'car', paid_by_user_id: null },
        { id: 2, date: '2026-11-10', amount: 5000, category: 'car', paid_by_user_id: null },
      ],
    };
    const D = computeD(data, '2026-11');
    expect(D.primes[4].value).toBe('−₹5,000');
    expect(D.primes[4].delta).toBe('+₹15,000');       // −5,000 − (−20,000) = +15,000
    expect(D.primes[4].dir).toBe('up');               // a smaller loss is an improvement
  });

  test('an expense dated in another month does not dent the selected month', () => {
    const data = {
      travel: [{
        id: 1, display_id: 'T1', booking_amount: 10000, cost_except_car: 2000, car_cost: 0, commission: 0,
        start_date: '2026-11-20', end_date: '2026-11-25',
      }],
      payments: [{ travel_booking_id: 1, amount: 10000, received_on: '2026-11-20' }],
      expenses: [{ id: 1, date: '2026-10-05', amount: 5000, category: 'car', paid_by_user_id: null }],
    };
    const D = computeD(data, '2026-11');
    expect(D.primes[4].value).toBe('₹8,000');         // Oct expense doesn't touch Nov
    expect(D.primes[4].neg).toBe(false);
  });

  test('with no month argument the primes default to the current month', () => {
    const D = computeD({});
    expect(D.primeMonth.sel).toBe('2026-12');
    expect(D.primeMonth.isCurrent).toBe(true);
  });
});
