// Unit tests for the shared list sort (used by Travel/Car bookings, Payments,
// Expenses). sortRows is the pure part; these lock its current behavior: default
// newest-first, direction flip, start-then-end date keys, created_at tie-break,
// pending (null) amounts grouped at the bottom of the default order, and that the
// input array is never mutated.
import { describe, expect, test } from 'vitest';
import { DEFAULT_SORT, sortRows } from '@/components/sortui.js';

const refs = (rows) => rows.map((r) => r.id);

describe('DEFAULT_SORT', () => {
  test('is date, descending (newest first)', () => {
    expect(DEFAULT_SORT()).toEqual({ by: 'date', dir: 'desc' });
  });
});

describe('sortRows — date', () => {
  const keys = { date: (r) => [r.start, r.end], amount: (r) => r.amount };
  const rows = [
    { id: 'A', start: '2026-03-01', end: '2026-03-02', created_at: '2026-01-01' },
    { id: 'B', start: '2026-03-05', end: '2026-03-06', created_at: '2026-01-01' },
    { id: 'C', start: '2026-03-03', end: '2026-03-04', created_at: '2026-01-01' },
  ];

  test('desc puts the latest start first', () => {
    expect(refs(sortRows(rows, { by: 'date', dir: 'desc' }, keys))).toEqual(['B', 'C', 'A']);
  });
  test('asc flips the order', () => {
    expect(refs(sortRows(rows, { by: 'date', dir: 'asc' }, keys))).toEqual(['A', 'C', 'B']);
  });
  test('same start is broken by the end date', () => {
    const r = [
      { id: 'late', start: '2026-03-01', end: '2026-03-10', created_at: '2026-01-01' },
      { id: 'early', start: '2026-03-01', end: '2026-03-05', created_at: '2026-01-01' },
    ];
    expect(refs(sortRows(r, { by: 'date', dir: 'desc' }, keys))).toEqual(['late', 'early']);
    expect(refs(sortRows(r, { by: 'date', dir: 'asc' }, keys))).toEqual(['early', 'late']);
  });
  test('equal dates fall back to created_at', () => {
    const r = [
      { id: 'old', start: '2026-03-01', end: '2026-03-02', created_at: '2026-01-02' },
      { id: 'new', start: '2026-03-01', end: '2026-03-02', created_at: '2026-01-09' },
    ];
    expect(refs(sortRows(r, { by: 'date', dir: 'desc' }, keys))).toEqual(['new', 'old']);
  });
});

describe('sortRows — amount', () => {
  const keys = { date: (r) => [r.start], amount: (r) => r.amount };
  test('desc orders high to low and groups pending (null) at the bottom', () => {
    const rows = [
      { id: 'mid', amount: 100, created_at: '2026-01-01' },
      { id: 'pending', amount: null, created_at: '2026-01-01' },
      { id: 'low', amount: 50, created_at: '2026-01-01' },
    ];
    expect(refs(sortRows(rows, { by: 'amount', dir: 'desc' }, keys))).toEqual(['mid', 'low', 'pending']);
  });
  test('equal amounts fall back to created_at', () => {
    const rows = [
      { id: 'old', amount: 100, created_at: '2026-01-02' },
      { id: 'new', amount: 100, created_at: '2026-01-09' },
    ];
    expect(refs(sortRows(rows, { by: 'amount', dir: 'desc' }, keys))).toEqual(['new', 'old']);
  });
});

describe('sortRows — added, and immutability', () => {
  const keys = { date: (r) => [r.start], amount: (r) => r.amount };
  test('added sorts by created_at', () => {
    const rows = [
      { id: 'first', created_at: '2026-01-01' },
      { id: 'third', created_at: '2026-01-03' },
    ];
    expect(refs(sortRows(rows, { by: 'added', dir: 'desc' }, keys))).toEqual(['third', 'first']);
  });
  test('returns a sorted copy and does not mutate the input', () => {
    const rows = [
      { id: 'A', start: '2026-03-01', created_at: '2026-01-01' },
      { id: 'B', start: '2026-03-05', created_at: '2026-01-01' },
    ];
    const before = refs(rows);
    sortRows(rows, { by: 'date', dir: 'desc' }, keys);
    expect(refs(rows)).toEqual(before);
  });
});
