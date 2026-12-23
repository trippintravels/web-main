import { describe, test, expect } from 'vitest';
import { csvCell, toCsv, carAmount, carNet, buildExport } from '@/lib/exportcsv.js';

describe('csvCell', () => {
  test('passes simple values through', () => {
    expect(csvCell('hi')).toBe('hi');
    expect(csvCell(42)).toBe('42');
    expect(csvCell(0)).toBe('0');
  });
  test('blanks null/undefined', () => {
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });
  test('quotes and escapes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
  });
});

describe('toCsv', () => {
  test('joins header + rows with CRLF', () => {
    const out = toCsv(['A', 'B'], [[1, 2], ['x,y', 'z']]);
    expect(out).toBe('A,B\r\n1,2\r\n"x,y",z');
  });
});

describe('carAmount / carNet', () => {
  test('flat fare', () => {
    expect(carAmount({ pricing_type: 'flat', flat_fare: 5000 })).toBe(5000);
  });
  test('distance pending until km entered', () => {
    expect(carAmount({ pricing_type: 'distance', base_fare: 1000, per_km_rate: 12 })).toBeNull();
    expect(carAmount({ pricing_type: 'distance', base_fare: 1000, per_km_rate: 12, distance_km: 100 })).toBe(2200);
  });
  test('net subtracts commission, toll, driver_cost', () => {
    expect(carNet({ pricing_type: 'flat', flat_fare: 5000, commission: 500, toll: 200, driver_cost: 800 })).toBe(3500);
    expect(carNet({ pricing_type: 'distance', base_fare: 1000, per_km_rate: 10 })).toBeNull();
  });
});

describe('buildExport — car', () => {
  const rows = [
    { id: 1, display_id: 'C1', origin: 'standalone', make: 'Toyota', model: 'Innova', registration_no: 'WB73U8875',
      driver_name: 'Ravi', duty_type: 'Hills', route: 'NJP to Gangtok', pricing_type: 'flat', flat_fare: 8000,
      commission: 0, toll: 300, driver_cost: 1000, cancelled: 0 },
    { id: 2, display_id: 'T6', origin: 'travel', make: 'Maruti', model: 'Dzire', registration_no: 'WB73X1',
      driver_name: 'Sam', pricing_type: 'distance', base_fare: 1000, per_km_rate: 12, distance_km: null, cancelled: 0 },
  ];
  const ctx = { payments: [{ car_booking_id: 1, amount: 5000 }] };

  test('selected columns come out in catalog order with labels', () => {
    const { headers, data } = buildExport('car', ['display_id', 'amount', 'net', 'status'], rows, ctx);
    // catalog order: display_id (Booking) < status (Booking) < amount (Pricing) < net (Money)
    expect(headers).toEqual(['Booking ID', 'Status', 'Amount', 'Net']);
    expect(data[0]).toEqual(['C1', 'Due', 8000, 6700]);
  });

  test('pending distance trip: blank amount, Status flags it', () => {
    const { data } = buildExport('car', ['display_id', 'status', 'amount', 'net'], rows, ctx);
    expect(data[1]).toEqual(['T6', 'Amount pending', '', '']);
  });

  test('paid/balance use the payments context', () => {
    const { headers, data } = buildExport('car', ['paid', 'balance'], rows, ctx);
    expect(headers).toEqual(['Paid', 'Balance']);
    expect(data[0]).toEqual([5000, 3000]); // 8000 fare - 5000 paid
  });

  test('cancelled booking reads Cancelled', () => {
    const { data } = buildExport('car', ['status'], [{ id: 9, pricing_type: 'flat', flat_fare: 1, cancelled: 1 }], {});
    expect(data[0]).toEqual(['Cancelled']);
  });
});

describe('buildExport — travel', () => {
  const rows = [
    // own fleet car: car_included + a linked car_bookings row (origin travel)
    { id: 10, display_id: 'T1', customer_name: 'Asha', booking_amount: 50000, cost_except_car: 10000,
      car_cost: 12000, commission: 2000, car_included: 1, cancelled: 0 },
    // external car: no linked row, ext fields present; car_cost funds no car pot
    { id: 11, display_id: 'T2', customer_name: 'Ben', booking_amount: 30000, cost_except_car: 5000,
      car_cost: 8000, commission: 0, car_included: 0, ext_car_no: 'WB01', ext_driver: 'Jo', cancelled: 0 },
  ];
  const ctx = {
    carb: [{ origin: 'travel', travel_booking_id: 10, car_id: 3, make: 'Toyota', model: 'Innova',
      registration_no: 'WB73U8875', driver_name: 'Ravi', toll: 500, driver_cost: 1500 }],
    payments: [{ travel_booking_id: 10, amount: 20000 }],
  };

  test('two-pot figures for an own-car booking', () => {
    const { headers, data } = buildExport('travel', ['display_id', 'travel_net', 'car_net', 'paid', 'balance'], rows, ctx);
    expect(headers).toEqual(['Booking ID', 'Travel net', 'Car net', 'Paid', 'Balance']);
    // travel_net = 50000 - 10000 - 12000 - 2000 = 26000; car_net = 12000 - 500 - 1500 = 10000
    // paid = 20000; balance = 50000 - 20000 = 30000
    expect(data[0]).toEqual(['T1', 26000, 10000, 20000, 30000]);
  });

  test('external car funds no car pot (car_net blank) and reports car type/vehicle', () => {
    const { data } = buildExport('travel', ['car_type', 'vehicle', 'car_driver', 'travel_net', 'car_net'], rows, ctx);
    // travel_net = 30000 - 5000 - 8000 - 0 = 17000
    expect(data[1]).toEqual(['External car', 'WB01', 'Jo', 17000, '']);
  });

  test('own-car vehicle/driver resolve from the linked car row', () => {
    const { data } = buildExport('travel', ['car_type', 'vehicle', 'car_driver'], rows, ctx);
    expect(data[0]).toEqual(['Our own car', 'Toyota Innova · WB73U8875', 'Ravi']);
  });
});
