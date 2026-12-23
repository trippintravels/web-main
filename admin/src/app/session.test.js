// Unit tests for the current-user holder. currentUserLabel drives audit fields
// (e.g. Settlements' settled_by), so its fallback order matters: full name, then
// email, then the caller's fallback, then "Administrator".
import { beforeEach, describe, expect, test } from 'vitest';
import { currentUserLabel, getCurrentUser, setCurrentUser } from '@/app/session.js';

beforeEach(() => { setCurrentUser(null); }); // module singleton — reset between tests

describe('currentUserLabel', () => {
  test('defaults to Administrator when nobody is signed in', () => {
    expect(currentUserLabel()).toBe('Administrator');
  });
  test('uses a caller-supplied fallback when there is no user', () => {
    expect(currentUserLabel('System')).toBe('System');
  });
  test('prefers the full name once a user is set', () => {
    setCurrentUser({ id: 1, name: 'Akash', email: 'a@x.test' });
    expect(currentUserLabel('System')).toBe('Akash');
  });
  test('falls back to email when the user has no name', () => {
    setCurrentUser({ id: 2, email: 'a@x.test' });
    expect(currentUserLabel('System')).toBe('a@x.test');
  });
});

describe('getCurrentUser / setCurrentUser', () => {
  test('stores and clears the user', () => {
    const u = { id: 3, name: 'B' };
    setCurrentUser(u);
    expect(getCurrentUser()).toEqual(u);
    setCurrentUser(null);
    expect(getCurrentUser()).toBeNull();
  });
});
