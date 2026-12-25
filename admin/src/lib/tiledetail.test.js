// Unit tests for the prime-tile detail builder. Pure (no clock, no DOM): the scope is
// passed in explicitly, so each case fixes a month or a {from,to} range directly.
import { describe, expect, test } from 'vitest';
import { tileDetail } from '@/lib/tiledetail.js';

const data = {
  travel: [
    { id: 1, display_id: 'T1', customer_name: 'Alice', booking_amount: 10000, cost_except_car: 2000, car_cost: 0, commission: 0, start_date: '2026-11-20', end_date: '2026-11-25' },
  ],
  car: [
    { id: 3, display_id: 'C1', origin: 'standalone', pricing_type: 'flat', flat_fare: 2000, commission: 0, toll: 0, driver_cost: 0, car_id: 7, driver_id: 9, start_date: '2026-11-10', end_date: '2026-11-12' },
  ],
  cars: [{ id: 7, make: 'Toyota', model: 'Innova', registration_no: 'KA01AB1234' }],
  drivers: [{ id: 9, name: 'Ravi' }],
  payments: [
    { travel_booking_id: 1, amount: 10000, received_on: '2026-11-20' },
    { car_booking_id: 3, amount: 2000, received_on: '2026-11-11' },
  ],
  expenses: [{ display_id: 'E1', reason: 'Office rent', category: 'travel', amount: 3000, date: '2026-11-05' }],
};
const MONTH = { month: '2026-11' };
const RANGE = { from: '2026-11-01', to: '2026-11-30' };

describe('count tiles (by trip date)', () => {
  test('travel list carries the booking, customer and amount', () => {
    const d = tileDetail(data, MONTH, 'travel');
    expect(d.kind).toBe('list');
    expect(d.count).toBe(1);
    expect(d.rows[0]).toMatchObject({ id: 'T1', who: 'Alice', amount: 10000, cancelled: false });
  });
  test('car list resolves the car model and driver', () => {
    const d = tileDetail(data, MONTH, 'carb');
    expect(d.count).toBe(1);
    expect(d.rows[0].id).toBe('C1');
    expect(d.rows[0].who).toBe('Toyota Innova');
    expect(d.rows[0].sub).toContain('KA01AB1234');
    expect(d.rows[0].sub).toContain('driver Ravi');
    expect(d.rows[0].amount).toBe(2000);
  });
  test('an out-of-scope month lists nothing', () => {
    expect(tileDetail(data, { month: '2026-10' }, 'travel').count).toBe(0);
  });
});

describe('money tiles (by collection date) sum to the tile', () => {
  test('revenue = gross of every booking paid in scope', () => {
    const d = tileDetail(data, MONTH, 'revenue');
    expect(d.kind).toBe('money');
    expect(d.total).toBe(12000);                // 10000 travel + 2000 car
    expect(d.rows).toHaveLength(2);
    expect(d.total).toBe(d.rows.reduce((s, r) => s + r.amount, 0));
  });
  test('net = each booking\u2019s net after its own costs', () => {
    const d = tileDetail(data, MONTH, 'net');
    expect(d.total).toBe(10000);                // (10000−2000) + 2000
    expect(d.total).toBe(d.rows.reduce((s, r) => s + r.amount, 0));
  });
  test('net after expenses subtracts the period\u2019s expenses', () => {
    const d = tileDetail(data, MONTH, 'netexp');
    expect(d.netSubtotal).toBe(10000);
    expect(d.expenses).toHaveLength(1);
    expect(d.expenses[0].amount).toBe(-3000);
    expect(d.total).toBe(7000);
  });
  test('a custom range gives the same figures as the covering month', () => {
    expect(tileDetail(data, RANGE, 'revenue').total).toBe(12000);
    expect(tileDetail(data, RANGE, 'net').total).toBe(10000);
    expect(tileDetail(data, RANGE, 'netexp').total).toBe(7000);
  });
});

describe('cash collected tile (by received_on)', () => {
  test('lists every payment in scope, resolved to its booking, summing to the total', () => {
    const d = tileDetail(data, MONTH, 'cash');
    expect(d.kind).toBe('cash');
    expect(d.count).toBe(2);
    expect(d.total).toBe(12000);                       // ₹10,000 travel + ₹2,000 car, both received in Nov
    expect(d.total).toBe(d.rows.reduce((s, r) => s + r.amount, 0));
    expect(d.rows.find((r) => r.id === 'T1').who).toBe('Alice');
    expect(d.rows.find((r) => r.id === 'C1').who).toBe('Toyota Innova');
  });
  test('a split payment is attributed to the month its cash actually arrived', () => {
    const split = {
      travel: [{ id: 1, display_id: 'T1', customer_name: 'Zoe', booking_amount: 20000, start_date: '2026-10-20', end_date: '2026-10-25' }],
      payments: [
        { travel_booking_id: 1, amount: 15000, received_on: '2026-10-28' },
        { travel_booking_id: 1, amount: 5000, received_on: '2026-11-04' },
      ],
    };
    expect(tileDetail(split, { month: '2026-10' }, 'cash').total).toBe(15000);
    expect(tileDetail(split, { month: '2026-11' }, 'cash').total).toBe(5000);
  });
});

describe('cancellation reversal', () => {
  const cancelled = {
    travel: [{ id: 1, display_id: 'T1', customer_name: 'Bob', booking_amount: 10000, cost_except_car: 0, car_cost: 0, commission: 0, start_date: '2026-11-01', end_date: '2026-11-02', cancelled: 1, cancelled_at: '2026-11-15' }],
    payments: [{ travel_booking_id: 1, amount: 10000, received_on: '2026-11-03' }],
  };
  test('a booking paid then cancelled in scope nets to zero across a + and − line', () => {
    const d = tileDetail(cancelled, MONTH, 'revenue');
    expect(d.rows).toHaveLength(2);
    expect(d.rows.map((r) => r.amount).sort((a, b) => a - b)).toEqual([-10000, 10000]);
    expect(d.total).toBe(0);
  });
});
