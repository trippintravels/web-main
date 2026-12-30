import { describe, expect, test } from 'vitest';
import {
  fmtWhen, actionBadge, entityLabel, actorLabel, prettyField, fmtVal, parseChanges, parseMeta,
  ACTIONS, ENTITIES,
} from '@/lib/auditfmt.js';

describe('fmtWhen (UTC → IST)', () => {
  test('adds 5:30 and formats house date + time', () => {
    expect(fmtWhen('2026-01-01 00:00:00')).toBe('1 Jan 2026 · 05:30');
  });
  test('rolls over midnight into the next day', () => {
    expect(fmtWhen('2026-12-29 18:30:00')).toBe('30 Dec 2026 · 00:00');
  });
  test('tolerates the ISO "T" separator', () => {
    expect(fmtWhen('2026-06-15T10:00:00')).toBe('15 Jun 2026 · 15:30');
  });
  test('malformed input is returned unchanged', () => {
    expect(fmtWhen('')).toBe('');
    expect(fmtWhen('nope')).toBe('nope');
    expect(fmtWhen(null)).toBe('');
  });
});

describe('actionBadge', () => {
  test('known actions map to a label + badge', () => {
    expect(actionBadge('create')).toEqual({ label: 'Created', badge: 'ok' });
    expect(actionBadge('cancel').badge).toBe('due');
    expect(actionBadge('payment.record').label).toBe('Recorded payment');
  });
  test('an unknown action degrades gracefully', () => {
    expect(actionBadge('whatever')).toEqual({ label: 'whatever', badge: 'wait' });
    expect(actionBadge(null).label).toBe('—');
  });
  test('every listed action has a mapping', () => {
    for (const a of ACTIONS) expect(actionBadge(a).label).not.toBe(a);
  });
});

describe('entityLabel', () => {
  test('known entities are humanised', () => {
    expect(entityLabel('travel_booking')).toBe('Travel booking');
    expect(entityLabel('user')).toBe('Partner');
    expect(entityLabel('split_config')).toBe('Revenue split');
  });
  test('unknown falls back to spaced words; empty is empty', () => {
    expect(entityLabel('odd_thing')).toBe('odd thing');
    expect(entityLabel('')).toBe('');
    expect(entityLabel(null)).toBe('');
  });
  test('every listed entity has a mapping', () => {
    for (const e of ENTITIES) expect(entityLabel(e)).toBeTruthy();
  });
});

describe('actorLabel', () => {
  test('prefers the joined partner name', () => {
    expect(actorLabel({ actor_name: 'Akash', actor_email: 'a@x.com' })).toBe('Akash');
  });
  test('falls back to the stored email when there is no name', () => {
    expect(actorLabel({ actor_name: '', actor_email: 'a@x.com' })).toBe('a@x.com');
  });
  test('no identity + via=token (local dev) reads "Development Mode"', () => {
    expect(actorLabel({ actor_name: '', actor_email: '', meta_json: '{"via":"token"}' })).toBe('Development Mode');
    expect(actorLabel({ meta_json: { via: 'token' } })).toBe('Development Mode');
  });
  test('no identity + not the token path stays "Unknown"', () => {
    expect(actorLabel({ actor_name: '', actor_email: '' })).toBe('Unknown');               // no meta at all
    expect(actorLabel({ meta_json: '{"via":"access"}' })).toBe('Unknown');                  // access with no email (shouldn't happen, but honest)
    expect(actorLabel({ meta_json: '{"ip":"1.2.3.4"}' })).toBe('Unknown');                  // old row, no via
    expect(actorLabel({ meta_json: 'not json' })).toBe('Unknown');                          // unparseable meta
    expect(actorLabel({})).toBe('Unknown');
    expect(actorLabel(null)).toBe('Unknown');
  });
});

describe('prettyField', () => {
  test('snake_case → Sentence case, leading underscores stripped', () => {
    expect(prettyField('cost_except_car')).toBe('Cost except car');
    expect(prettyField('_hotels_set')).toBe('Hotels set');
    expect(prettyField('amount')).toBe('Amount');
    expect(prettyField('')).toBe('');
  });
});

describe('fmtVal', () => {
  test('null/empty → em dash', () => {
    expect(fmtVal(null)).toBe('—');
    expect(fmtVal('')).toBe('—');
    expect(fmtVal(undefined)).toBe('—');
  });
  test('numbers, strings, arrays', () => {
    expect(fmtVal(0)).toBe('0');
    expect(fmtVal(5000)).toBe('5000');
    expect(fmtVal('hi')).toBe('hi');
    expect(fmtVal([1, 2, 3])).toBe('1, 2, 3');
  });
});

describe('parseChanges', () => {
  test('a {from,to} map becomes diff entries', () => {
    const out = parseChanges(JSON.stringify({ amount: { from: 5000, to: 6000 } }));
    expect(out).toEqual([{ field: 'Amount', from: 5000, to: 6000, diff: true }]);
  });
  test('a flat snapshot becomes value entries', () => {
    const out = parseChanges(JSON.stringify({ display_id: 'T6', pax: 4 }));
    expect(out).toEqual([
      { field: 'Display id', value: 'T6', diff: false },
      { field: 'Pax', value: 4, diff: false },
    ]);
  });
  test('accepts an already-parsed object', () => {
    expect(parseChanges({ note: { from: null, to: 'x' } })[0]).toEqual({ field: 'Note', from: null, to: 'x', diff: true });
  });
  test('null / bad JSON → empty list', () => {
    expect(parseChanges(null)).toEqual([]);
    expect(parseChanges('{bad')).toEqual([]);
    expect(parseChanges('')).toEqual([]);
  });
});

describe('parseMeta', () => {
  test('parses JSON context', () => {
    expect(parseMeta('{"ip":"1.2.3.4","method":"POST"}')).toEqual({ ip: '1.2.3.4', method: 'POST' });
  });
  test('null / bad → null', () => {
    expect(parseMeta(null)).toBe(null);
    expect(parseMeta('{bad')).toBe(null);
  });
});
