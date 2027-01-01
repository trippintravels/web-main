import { describe, test, expect } from 'vitest';
import { periodRange, filterByPeriod, attachTravellerStats, financeSummarySheet, buildGlobalWorkbook, DATASETS } from '@/lib/globalexport.js';

const fixture = () => ({
  travel: [{ id: 10, display_id: 'T1', customer_id: 1, start_date: '2027-01-05', end_date: '2027-01-08', booking_amount: 50000, cost_except_car: 10000, car_cost: 8000, commission: 2000, cancelled: 0, created_at: '2026-12-01 10:00:00' }],
  car: [
    { id: 3, display_id: 'C1', origin: 'standalone', customer_id: 2, start_date: '2027-01-10', end_date: '2027-01-10', pricing_type: 'flat', flat_fare: 6000, commission: 0, toll: 500, driver_cost: 1000, cancelled: 0, created_at: '2027-01-02 09:00:00' },
    { id: 9, display_id: 'TC1', origin: 'travel', travel_booking_id: 10, customer_id: 1, start_date: '2027-01-05', end_date: '2027-01-08', pricing_type: 'flat', flat_fare: 8000, commission: 300, toll: 200, driver_cost: 700, cancelled: 0, created_at: '2026-12-01 10:00:00' },
  ],
  payments: [{ id: 1, travel_booking_id: 10, amount: 50000, received_on: '2027-01-20' }, { id: 2, car_booking_id: 3, amount: 6000, received_on: '2027-01-12' }],
  expenses: [{ id: 1, date: '2027-01-15', amount: 15000, category: 'car', paid_by_user_id: 5 }, { id: 2, date: '2027-01-18', amount: 2000, category: 'agency', paid_by_user_id: null }],
  customers: [{ id: 1, name: 'Ana', phone: '900', created_at: '2027-01-03 10:00:00' }, { id: 2, name: 'Bob', phone: '901', created_at: '2026-11-01 10:00:00' }],
  enquiries: [{ id: 1, display_id: 'E1', name: 'Eve', created_at: '2027-01-05 11:00:00', status: 'new' }],
  cars: [{ id: 1, make: 'Toyota', model: 'Innova', registration_no: 'WB1', active: 1, created_at: '2027-01-04 10:00:00' }],
  drivers: [{ id: 1, name: 'Sam', contact: '999', active: 1, created_at: '2027-01-04 10:00:00' }],
  users: [{ id: 5, name: 'Partner A', email: 'a@x.com', active: 1, created_at: '2027-01-04 10:00:00' }],
});
const JAN = periodRange('month', { year: 2027, month: 1 });

describe('periodRange', () => {
  test('month → first/last day + label + tag', () => {
    expect(JAN).toMatchObject({ from: '2027-01-01', to: '2027-01-31', label: 'January 2027', tag: '2027-01' });
  });
  test('year → whole year', () => {
    expect(periodRange('year', { year: 2027 })).toMatchObject({ from: '2027-01-01', to: '2027-12-31', label: 'Year 2027', tag: '2027' });
  });
  test('all → spans every date', () => {
    expect(periodRange('all')).toMatchObject({ from: '0000-01-01', to: '9999-12-31', label: 'All time', tag: 'all' });
  });
  test('custom → passes the given bounds through', () => {
    const p = periodRange('custom', { from: '2027-02-01', to: '2027-03-15' });
    expect(p).toMatchObject({ from: '2027-02-01', to: '2027-03-15', tag: '2027-02-01_to_2027-03-15' });
  });
  test('February leap-aware end day', () => {
    expect(periodRange('month', { year: 2028, month: 2 }).to).toBe('2028-02-29');
  });
});

describe('filterByPeriod', () => {
  test('keeps rows whose own date is inside the window, drops the rest', () => {
    const rows = [{ d: '2027-01-10' }, { d: '2027-02-01' }, { d: '2026-12-31' }, { d: null }];
    expect(filterByPeriod(rows, 'd', '2027-01-01', '2027-01-31')).toEqual([{ d: '2027-01-10' }]);
  });
});

describe('attachTravellerStats', () => {
  test('adds all-time revenue + booking counts per customer (cancellations excluded)', () => {
    const d = fixture();
    const [ana, bob] = attachTravellerStats(d.customers, d.travel, d.car);
    expect(ana).toMatchObject({ _travel: 1, _car: 1, _bookings: 2, _revenue: 58000 }); // trip 50000 + own-trip car 8000
    expect(bob).toMatchObject({ _travel: 0, _car: 1, _bookings: 1, _revenue: 6000 });
  });
});

describe('financeSummarySheet', () => {
  const sheet = financeSummarySheet(fixture(), { ...JAN, generatedAt: '2027-02-01 09:00' });
  const val = (label) => (sheet.rows.find((r) => r[0] === label) || [])[1];
  // scoped lookup: first matching label at/after a section header (labels like "− Commission" recur)
  const valAfter = (section, label) => { const i = sheet.rows.findIndex((r) => r[0] === section); return (sheet.rows.slice(i).find((r) => r[0] === label) || [])[1]; };

  test('named "Summary" with period + generated meta', () => {
    expect(sheet.name).toBe('Summary');
    expect(val('Period')).toBe('January 2027');
    expect(val('Generated')).toBe('2027-02-01 09:00');
  });
  test('cash-collected block splits by booking type and totals', () => {
    expect(val('  Travel booking payments')).toBe(50000);
    expect(val('  Car booking payments')).toBe(6000);
    expect(val('  = Cash collected (in)')).toBe(56000);
  });
  test('travel book is a deduction chain that reconciles to travel net', () => {
    const at = (l) => valAfter('  Travel book', l);
    expect(at('    Gross (booking amount)')).toBe(50000);
    expect(at('    − Cost except car')).toBe(-10000);
    expect(at('    − Car cost (paid to car book)')).toBe(-8000);
    expect(at('    − Commission')).toBe(-2000);
    expect(at('    = Travel net')).toBe(30000);
    expect(50000 - 10000 - 8000 - 2000).toBe(30000); // column adds up
  });
  test('car book (own-trip + standalone) reconciles to car net, and the two books sum to net profit', () => {
    const at = (l) => valAfter('  Car book (own-trip + standalone cars)', l);
    expect(at('    Gross (fare)')).toBe(14000);       // 8000 own-trip + 6000 standalone
    expect(at('    − Commission')).toBe(-300);
    expect(at('    − Toll')).toBe(-700);              // 200 + 500
    expect(at('    − Driver cost')).toBe(-1700);      // 700 + 1000
    expect(at('    = Car net')).toBe(11300);
    expect(14000 - 300 - 700 - 1700).toBe(11300);
    expect(val('  = Net profit (travel net + car net)')).toBe(41300); // 30000 + 11300
  });
  test('expenses + P&L block', () => {
    expect(val('  Travel pot')).toBe(2000);
    expect(val('  Car pot')).toBe(15000);
    expect(val('  = Expenses (out)')).toBe(17000);
    expect(val('      of which paid from pot')).toBe(2000);
    expect(val('      of which partner-paid (reimbursable)')).toBe(15000);
    expect(val('  Net profit')).toBe(41300);
    expect(val('  − Expenses (out)')).toBe(-17000);
    expect(val('  = Net after expenses')).toBe(24300); // 41300 − 17000
  });
  test('recognised counts + as-of-now dues', () => {
    expect(val('  Travel trips')).toBe(1);
    expect(val('  Car bookings')).toBe(1);  // standalone only; the own-trip car rides with its trip
    expect(val('  Outstanding to receive (from customers)')).toBe(0);
    expect(val('    from travel bookings')).toBe(0);
    expect(val('    from car bookings')).toBe(0);
    expect(val('  Pending partner reimbursements')).toBe(15000); // full partner-paid claim carried as pending by the waterfall
  });
  test('outstanding splits travel vs car and excludes own-trip + cancelled cars', () => {
    const data = {
      travel: [{ id: 1, booking_amount: 10000, start_date: '2027-01-01', cancelled: 0 }],
      car: [
        { id: 2, origin: 'standalone', pricing_type: 'flat', flat_fare: 5000, start_date: '2027-01-01', cancelled: 0 },
        { id: 3, origin: 'travel', travel_booking_id: 1, pricing_type: 'flat', flat_fare: 4000, start_date: '2027-01-01', cancelled: 0 }, // own-trip → not separately receivable
        { id: 4, origin: 'standalone', pricing_type: 'flat', flat_fare: 2000, start_date: '2027-01-01', cancelled: 1 }, // cancelled → excluded
      ],
      payments: [{ id: 1, travel_booking_id: 1, amount: 4000, received_on: '2027-01-02' }, { id: 2, car_booking_id: 2, amount: 1000, received_on: '2027-01-02' }],
      expenses: [], customers: [],
    };
    const sheet = financeSummarySheet(data, periodRange('all'));
    const v = (l) => (sheet.rows.find((r) => r[0] === l) || [])[1];
    expect(v('    from travel bookings')).toBe(6000); // 10000 − 4000
    expect(v('    from car bookings')).toBe(4000);    // standalone 5000 − 1000; own-trip + cancelled excluded
    expect(v('  Outstanding to receive (from customers)')).toBe(10000);
  });
});

describe('buildGlobalWorkbook', () => {
  test('summary first, then one sheet per selected dataset in catalog order', () => {
    const sheets = buildGlobalWorkbook({ ids: DATASETS.map((d) => d.id), summary: true }, JAN, fixture());
    expect(sheets.map((s) => s.name)).toEqual([
      'Summary', 'Travel bookings', 'Car bookings', 'Payments', 'Expenses', 'Travellers', 'Enquiries', 'Cars', 'Drivers', 'Partners',
    ]);
  });
  test('Finance sheets are period-scoped; Customer/Operations export in full', () => {
    const sheets = buildGlobalWorkbook({ ids: ['payment', 'traveller', 'travel'], summary: false }, JAN, fixture());
    const byName = Object.fromEntries(sheets.map((s) => [s.name, s]));
    expect(sheets.map((s) => s.name)).toEqual(['Travel bookings', 'Payments', 'Travellers']);
    expect(byName.Payments.rows.length).toBe(1 + 2);      // finance → header + 2 Jan payments
    expect(byName['Travel bookings'].rows.length).toBe(1 + 1); // finance → header + 1 Jan booking
    expect(byName.Travellers.rows.length).toBe(1 + 2);    // customer → full: header + BOTH Ana & Bob (not period-filtered)
  });
  test('Travellers is a single sheet (no booking-history sheet in the global export)', () => {
    const sheets = buildGlobalWorkbook({ ids: ['traveller'], summary: false }, JAN, fixture());
    expect(sheets.map((s) => s.name)).toEqual(['Travellers']);
  });
  test('summary off + no datasets → no sheets (caller guards the empty workbook)', () => {
    expect(buildGlobalWorkbook({ ids: [], summary: false }, JAN, fixture())).toEqual([]);
  });
});
