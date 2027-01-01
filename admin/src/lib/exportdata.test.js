import { describe, test, expect } from 'vitest';
import { carAmount, carNet, buildExport, buildExportSheets, buildTravellerSheets } from '@/lib/exportdata.js';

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

  test('a cancelled booking owes nothing → Balance 0 (so a column sum ties out to outstanding)', () => {
    const c = buildExport('car', ['amount', 'balance'], [{ id: 9, pricing_type: 'flat', flat_fare: 1500, cancelled: 1 }], {});
    expect(c.data[0]).toEqual([1500, 0]); // fare still shown, but nothing receivable
    const t = buildExport('travel', ['booking_amount', 'balance'], [{ id: 9, booking_amount: 20000, cancelled: 1 }], { payments: [] });
    expect(t.data[0]).toEqual([20000, 0]);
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

describe('buildExport — payments', () => {
  const travel = [{ id: 10, display_id: 'T1', customer_name: 'Ana', customer_phone: '9000000001', booking_amount: 50000, cancelled: 0 }];
  const carb = [
    { id: 3, display_id: 'C1', origin: 'standalone', customer_name: 'Bob', customer_phone: '9000000002', pricing_type: 'flat', flat_fare: 6000, cancelled: 0 },
    { id: 5, display_id: 'C2', origin: 'standalone', customer_name: 'Cid', pricing_type: 'distance', base_fare: 1000, per_km_rate: 10, cancelled: 0 },
  ];
  // full payment set (drives paid-so-far/balance): T1 part-paid 20000; C1 fully paid 6000
  const payments = [
    { id: 1, travel_booking_id: 10, amount: 20000, received_on: '2026-12-01', note: 'advance' },
    { id: 2, car_booking_id: 3, amount: 6000, received_on: '2026-12-05', note: null },
    { id: 3, car_booking_id: 5, amount: 1000, received_on: '2026-12-06', note: null },
  ];
  const ctx = { travel, carb, payments };
  const keys = ['id', 'type', 'amount', 'booking_id', 'customer', 'phone', 'booking_amount', 'booking_paid', 'booking_balance', 'booking_status'];

  test('travel payment resolves its booking, paid-so-far and a Due status', () => {
    const { headers, data } = buildExport('payment', keys, [payments[0]], ctx);
    expect(headers).toEqual(['Payment ID', 'Type', 'Amount', 'Booking ID', 'Customer / passenger', 'Phone', 'Booking amount', 'Booking paid so far', 'Booking balance', 'Booking status']);
    expect(data[0]).toEqual([1, 'Travel', 20000, 'T1', 'Ana', '9000000001', 50000, 20000, 30000, 'Due']);
  });
  test('standalone car payment, fully paid', () => {
    const { data } = buildExport('payment', keys, [payments[1]], ctx);
    expect(data[0]).toEqual([2, 'Car', 6000, 'C1', 'Bob', '9000000002', 6000, 6000, 0, 'Paid']);
  });
  test('distance car with no km → booking amount blank, status Amount pending', () => {
    const { data } = buildExport('payment', ['id', 'type', 'booking_id', 'booking_amount', 'booking_balance', 'booking_status'], [payments[2]], ctx);
    expect(data[0]).toEqual([3, 'Car', 'C2', '', '', 'Amount pending']);
  });
});

describe('buildExport — expenses', () => {
  const users = [{ id: 1, name: 'Asha' }];
  const rows = [
    { id: 1, date: '2026-12-02', amount: 3000, category: 'car', reason: 'Service', remarks: 'front brakes', paid_by_user_id: 1, paid_by_name: 'Asha', created_at: '2026-12-02 10:00:00' },
    { id: 2, date: '2026-12-03', amount: 5000, category: 'agency', reason: 'Insurance', remarks: null, paid_by_user_id: null, created_at: '2026-12-03 09:00:00' },
  ];
  const keys = ['id', 'date', 'amount', 'category', 'pot', 'reason', 'remarks', 'paid_by', 'paid_type'];

  test('partner-paid car expense', () => {
    const { headers, data } = buildExport('expense', keys, [rows[0]], { users });
    expect(headers).toEqual(['Expense ID', 'Date', 'Amount', 'Category', 'Pot', 'Reason', 'Remarks', 'Paid by', 'Payment type']);
    expect(data[0]).toEqual([1, '2026-12-02', 3000, 'Car', 'Car pot', 'Service', 'front brakes', 'Asha', 'Partner (reimbursed)']);
  });
  test('pot-paid travel expense names the pot and reports From pot', () => {
    const { data } = buildExport('expense', keys, [rows[1]], { users });
    expect(data[0]).toEqual([2, '2026-12-03', 5000, 'Travel', 'Travel pot', 'Insurance', '', 'Travel pot', 'From pot']);
  });
});

describe('buildTravellerSheets', () => {
  const rows = [{ id: 1, name: 'Ana', phone: '9000000001', created_at: '2026-11-01 10:00:00', _revenue: 56000, _bookings: 2, _travel: 1, _car: 1 }];
  const ctx = {
    travel: [{ id: 10, display_id: 'T1', customer_id: 1, itinerary: 'Darjeeling', start_date: '2026-12-01', end_date: '2026-12-05', booking_amount: 50000, cancelled: 0, created_at: '2026-11-01 10:00:00' }],
    carb: [{ id: 3, display_id: 'C1', customer_id: 1, make: 'Toyota', model: 'Innova', registration_no: 'WB1', route: 'Airport', duty_type: 'Airport', pricing_type: 'flat', flat_fare: 6000, cancelled: 0, start_date: '2026-12-10', end_date: '2026-12-10', created_at: '2026-11-02 10:00:00' }],
    payments: [{ travel_booking_id: 10, amount: 20000 }, { car_booking_id: 3, amount: 6000 }],
  };
  const detailKeys = ['name', 'phone', 'revenue', 'bookings', 'travel_count', 'car_count', 'added'];

  test('without the history toggle → one sheet, with the relabelled count headers + numeric values', () => {
    const sheets = buildTravellerSheets(detailKeys, rows, ctx);
    expect(sheets.map(s => s.name)).toEqual(['Travellers']);
    expect(sheets[0].rows[0]).toEqual(['Name', 'Phone', 'Revenue', 'Bookings count', 'Travel bookings count', 'Car bookings count', 'Added']);
    // revenue + counts are real numbers (so Excel treats them numerically); phone stays a string
    expect(sheets[0].rows[1]).toEqual(['Ana', '9000000001', 56000, 2, 1, 1, '2026-11-01']);
  });
  test('with the history toggle → a second "Booking history" sheet (travel + car)', () => {
    const sheets = buildTravellerSheets([...detailKeys, 'history'], rows, ctx);
    expect(sheets.map(s => s.name)).toEqual(['Travellers', 'Booking history']);
    const hist = sheets[1].rows;
    expect(hist[0]).toEqual(['Traveller', 'Phone', 'Booking ID', 'Type', 'Start date', 'End date', 'Details', 'Amount', 'Paid', 'Balance', 'Status', 'Recorded']);
    expect(hist[1]).toEqual(['Ana', '9000000001', 'T1', 'Travel', '2026-12-01', '2026-12-05', 'Darjeeling', 50000, 20000, 30000, 'Due', '2026-11-01 10:00:00']);
    expect(hist[2]).toEqual(['Ana', '9000000001', 'C1', 'Car', '2026-12-10', '2026-12-10', 'Toyota Innova · WB1 · Airport', 6000, 6000, 0, 'Paid', '2026-11-02 10:00:00']);
  });
  test('the history toggle is not emitted as a details column', () => {
    const sheets = buildTravellerSheets([...detailKeys, 'history'], rows, ctx);
    expect(sheets[0].rows[0]).not.toContain('Booking History');
  });
});

describe('buildExportSheets', () => {
  test('a table kind → a single named sheet (header row + data rows)', () => {
    const rows = [{ id: 1, date: '2026-12-02', amount: 3000, category: 'car', reason: 'Service', paid_by_user_id: 1, paid_by_name: 'Asha' }];
    const sheets = buildExportSheets('expense', ['id', 'date', 'amount'], rows, { users: [{ id: 1, name: 'Asha' }] });
    expect(sheets.map(s => s.name)).toEqual(['Expenses']);
    expect(sheets[0].rows[0]).toEqual(['Expense ID', 'Date', 'Amount']);
    expect(sheets[0].rows[1]).toEqual([1, '2026-12-02', 3000]);
  });
  test('each table kind gets its own worksheet name', () => {
    const name = (k) => buildExportSheets(k, ['id'], [], {})[0].name;
    expect(name('travel')).toBe('Travel bookings');
    expect(name('car')).toBe('Car bookings');
    expect(name('payment')).toBe('Payments');
    expect(name('expense')).toBe('Expenses');
  });
  test('traveller kind delegates to the two-sheet builder', () => {
    const rows = [{ id: 1, name: 'Ana', phone: '9000000001', _revenue: 0, _bookings: 0, _travel: 0, _car: 0 }];
    const sheets = buildExportSheets('traveller', ['name', 'phone', 'history'], rows, { travel: [], carb: [], payments: [] });
    expect(sheets.map(s => s.name)).toEqual(['Travellers', 'Booking history']);
  });
});
