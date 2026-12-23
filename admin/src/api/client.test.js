// Unit tests for the API gateway. fileUrl is pure; the request helpers (get/post/…)
// are fetch glue, so fetch is stubbed to lock the contract: path + method + JSON body
// + bearer header out, parsed JSON back, and a thrown Error carrying { status, data }
// on a non-2xx response.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { del, fileUrl, get, post } from '@/api/client.js';

afterEach(() => { vi.unstubAllGlobals(); });

const okFetch = (payload, status = 200) =>
  vi.fn(async () => ({ ok: true, status, json: async () => payload }));

describe('fileUrl', () => {
  test('encodes the R2 key into the file endpoint', () => {
    expect(fileUrl('cars/WB 73/insurance.pdf')).toBe('/admin/file?key=cars%2FWB%2073%2Finsurance.pdf');
  });
});

describe('request helpers', () => {
  test('get hits /admin/<path> with GET and returns parsed JSON', async () => {
    const fetchMock = okFetch({ data: [{ id: 1 }] });
    vi.stubGlobal('fetch', fetchMock);
    const out = await get('cars');
    expect(out).toEqual({ data: [{ id: 1 }] });
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('/admin/cars');
    expect(opts.method).toBe('GET');
    expect(opts.headers.Authorization).toMatch(/^Bearer /);
  });

  test('post sends method POST with a JSON-serialised body', async () => {
    const fetchMock = okFetch({ data: { id: 9 } });
    vi.stubGlobal('fetch', fetchMock);
    await post('payments', { amount: 500 });
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('/admin/payments');
    expect(opts.method).toBe('POST');
    expect(opts.body).toBe(JSON.stringify({ amount: 500 }));
    expect(opts.headers['content-type']).toBe('application/json');
  });

  test('del sends method DELETE', async () => {
    const fetchMock = okFetch(null, 204);
    vi.stubGlobal('fetch', fetchMock);
    await del('payments/3');
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
  });

  test('a non-2xx response throws an Error carrying status and the server body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false, status: 409, statusText: 'Conflict', json: async () => ({ error: 'in_use', detail: 'still referenced' }),
    })));
    await expect(get('drivers/5?hard=1')).rejects.toMatchObject({
      status: 409,
      data: { error: 'in_use', detail: 'still referenced' },
    });
  });

  test('the thrown error message prefers the server error field', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false, status: 400, statusText: 'Bad Request', json: async () => ({ error: 'bad_amount' }),
    })));
    await expect(post('payments', {})).rejects.toThrow('bad_amount');
  });
});
