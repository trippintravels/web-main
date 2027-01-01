// Unit tests for the pure History-API route map. These cover the whole routing
// contract that can be exercised without a browser (the show/push wiring in
// app.js needs the DOM + history and is verified live). The drift guard below is
// the important one: it fails if app.js grows a screen without a matching slug.
import { describe, expect, test } from 'vitest';
import { keyFromPath, pathFromKey, ROUTE_KEYS } from '@/app/router.js';

// The screens app.js registers in SCREENS. Kept here on purpose as an independent
// copy: if the two drift, this list is what forces the slug to be added.
const EXPECTED_KEYS = [
  'dashboard', 'enquiries', 'travel', 'carb', 'payments', 'travellers', 'cars',
  'drivers', 'partners', 'expenses', 'settlements', 'moneyflow', 'devconsole',
];

describe('route map', () => {
  test('covers exactly the known screens (drift guard)', () => {
    expect([...ROUTE_KEYS].sort()).toEqual([...EXPECTED_KEYS].sort());
  });

  test('round-trips every key through its path', () => {
    for (const k of ROUTE_KEYS) expect(keyFromPath(pathFromKey(k))).toBe(k);
  });

  test('dashboard is the root path', () => {
    expect(pathFromKey('dashboard')).toBe('/');
    expect(keyFromPath('/')).toBe('dashboard');
    expect(keyFromPath('')).toBe('dashboard');
  });

  test('multi-word screens get friendly slugs', () => {
    expect(pathFromKey('travel')).toBe('/travel-bookings');
    expect(pathFromKey('carb')).toBe('/car-bookings');
    expect(pathFromKey('moneyflow')).toBe('/money-flow');
    expect(pathFromKey('devconsole')).toBe('/developers-console');
  });

  test('the old audit-logs slug still resolves (alias), but is not the canonical path', () => {
    expect(keyFromPath('/audit-logs')).toBe('devconsole');   // old bookmark still opens it
    expect(keyFromPath('/audit-logs/')).toBe('devconsole');
    expect(pathFromKey('devconsole')).toBe('/developers-console'); // boot normalises the bar to this
  });

  test('a trailing slash is tolerated', () => {
    expect(keyFromPath('/payments/')).toBe('payments');
  });

  test('only the first segment matters (future deep links degrade to the screen)', () => {
    expect(keyFromPath('/travel-bookings/T6')).toBe('travel');
  });

  test('an unknown path returns null so the caller can fall back', () => {
    expect(keyFromPath('/nope')).toBe(null);
    expect(keyFromPath('/admin')).toBe(null);   // the API path is never a screen
  });

  test('an unknown key produces the home path, never a broken href', () => {
    expect(pathFromKey('bogus')).toBe('/');
  });
});
