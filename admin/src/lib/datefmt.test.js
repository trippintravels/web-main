import { describe, test, expect } from 'vitest';
import { pad2, parseISO, formatHouse, todayISO } from '@/lib/datefmt.js';

describe('pad2', () => {
  test('pads single digits, leaves two alone', () => {
    expect(pad2(1)).toBe('01');
    expect(pad2(9)).toBe('09');
    expect(pad2(10)).toBe('10');
    expect(pad2(12)).toBe('12');
  });
});

describe('parseISO', () => {
  test('parses a valid ISO date', () => {
    expect(parseISO('2026-12-22')).toEqual({ y: 2026, m: 12, d: 22 });
    expect(parseISO('2026-01-05')).toEqual({ y: 2026, m: 1, d: 5 });
  });
  test('trims surrounding whitespace', () => {
    expect(parseISO('  2026-03-14  ')).toEqual({ y: 2026, m: 3, d: 14 });
  });
  test('rejects empty, null and malformed values', () => {
    expect(parseISO('')).toBeNull();
    expect(parseISO(null)).toBeNull();
    expect(parseISO(undefined)).toBeNull();
    expect(parseISO('2026-12')).toBeNull();
    expect(parseISO('22/12/2026')).toBeNull();
    expect(parseISO('2026-12-22T00:00')).toBeNull();
  });
  test('rejects out-of-range month and day', () => {
    expect(parseISO('2026-13-01')).toBeNull();
    expect(parseISO('2026-00-10')).toBeNull();
    expect(parseISO('2026-05-00')).toBeNull();
    expect(parseISO('2026-05-32')).toBeNull();
  });
});

describe('formatHouse', () => {
  test('formats to "D Mon YYYY"', () => {
    expect(formatHouse('2026-12-22')).toBe('22 Dec 2026');
    expect(formatHouse('2027-03-14')).toBe('14 Mar 2027');
    expect(formatHouse('2026-01-05')).toBe('5 Jan 2026');
  });
  test('empty / invalid → empty string', () => {
    expect(formatHouse('')).toBe('');
    expect(formatHouse(null)).toBe('');
    expect(formatHouse('nonsense')).toBe('');
  });
});

describe('todayISO', () => {
  test('returns a well-formed ISO date that parses back', () => {
    const iso = todayISO();
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parseISO(iso)).not.toBeNull();
  });
});
