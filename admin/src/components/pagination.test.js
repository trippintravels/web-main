import { describe, expect, test } from 'vitest';
import { pageItems, renderPagination, paginate } from '@/components/pagination.js';

describe('pageItems', () => {
  test('first page of 10 → 1 2 3 … 8 9 10 (matches the house design)', () => {
    expect(pageItems(1, 10)).toEqual([1, 2, 3, '…', 8, 9, 10]);
  });
  test('last page of 10 is symmetric', () => {
    expect(pageItems(10, 10)).toEqual([1, 2, 3, '…', 8, 9, 10]);
  });
  test('a middle page on a large set has a gap on both sides', () => {
    expect(pageItems(10, 20)).toEqual([1, 2, 3, '…', 9, 10, 11, '…', 18, 19, 20]);
  });
  test('a 2-page gap collapses to a single ellipsis', () => {
    // page 7 of 9: edges {1,2,3} + {7,8,9}, around-7 {6,7,8} → 4,5 missing → "…"
    expect(pageItems(7, 9)).toEqual([1, 2, 3, '…', 6, 7, 8, 9]);
  });
  test('a lone missing page is filled, never shown as an ellipsis', () => {
    // page 1 of 7: edges {1,2,3} + {5,6,7} leave only page 4 between → fill, no "…"
    expect(pageItems(1, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
  test('small sets show every page with no gaps', () => {
    expect(pageItems(1, 1)).toEqual([1]);
    expect(pageItems(2, 5)).toEqual([1, 2, 3, 4, 5]);
  });
  test('clamps an out-of-range current page', () => {
    expect(pageItems(99, 4)).toEqual([1, 2, 3, 4]);
    expect(pageItems(0, 4)).toEqual([1, 2, 3, 4]);
  });
  test('coerces a zero/negative page count to a single page', () => {
    expect(pageItems(1, 0)).toEqual([1]);
  });
});

describe('renderPagination', () => {
  test('marks the current page and reflects it in the jump box', () => {
    const html = renderPagination({ page: 3, pageCount: 10, pageSize: 20 });
    expect(html).toContain('data-page="3"');
    expect(html).toContain('is-current');
    expect(html).toContain('value="3"');
    expect(html).toContain('of 10');
  });
  test('disables first/prev on page 1 and keeps next/last live', () => {
    const html = renderPagination({ page: 1, pageCount: 5, pageSize: 10 });
    expect(html).toMatch(/data-pg="first"[^>]* disabled/);
    expect(html).toMatch(/data-pg="prev"[^>]* disabled/);
    expect(html).not.toMatch(/data-pg="next"[^>]* disabled/);
  });
  test('merges the current page size into the options and selects it', () => {
    const html = renderPagination({ page: 1, pageCount: 2, pageSize: 25 });
    expect(html).toContain('<option value="25" selected>25</option>');
  });
});

describe('paginate (client-side slice)', () => {
  const rows = Array.from({ length: 25 }, (_, i) => i + 1);
  test('slices the current page and reports totals', () => {
    const state = { page: 2, pageSize: 10 };
    const r = paginate(rows, state);
    expect(r.slice).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(r.total).toBe(25);
    expect(r.pageCount).toBe(3);
    expect(r.html).toContain('tt-pager');
  });
  test('clamps an out-of-range page and writes it back to state', () => {
    const state = { page: 9, pageSize: 10 };
    const r = paginate(rows, state);
    expect(r.page).toBe(3);
    expect(state.page).toBe(3);         // clamp persisted
    expect(r.slice).toEqual([21, 22, 23, 24, 25]);
  });
  test('still shows the pager (page 1 of 1) when everything fits on one page', () => {
    const state = { page: 1, pageSize: 50 };
    const r = paginate(rows, state);
    expect(r.pageCount).toBe(1);
    expect(r.html).toContain('tt-pager');
    expect(r.html).toContain('of 1');
    expect(r.slice).toHaveLength(25);
  });
  test('an empty set (no rows) renders no pager', () => {
    const state = { page: 1, pageSize: 10 };
    const r = paginate([], state);
    expect(r.slice).toEqual([]);
    expect(r.pageCount).toBe(1);
    expect(r.html).toBe('');
  });
});
