import { describe, expect, it } from 'vitest';
import { ApiClient, NetworkError } from '../src/core/api/client';

describe('зеркала API', () => {
  it('при сетевой ошибке читает через зеркало и дальше начинает с него', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://main.test')) throw new TypeError('Network request failed');
      return Response.json({ ok: true });
    }) as typeof fetch;
    const api = new ApiClient({
      baseUrl: 'https://main.test/api/v1',
      mirrors: ['https://mirror.test/api/v1'],
      fetch: fetchImpl,
    });
    expect(await api.get('/health', { auth: 'none' })).toEqual({ ok: true });
    expect(calls).toEqual(['https://main.test/api/v1/health', 'https://mirror.test/api/v1/health']);
    expect(api.activeBaseUrl).toBe('https://mirror.test/api/v1');
    await api.get('/health', { auth: 'none' });
    expect(calls.at(-1)).toBe('https://mirror.test/api/v1/health');
  });

  it('запись не повторяет на зеркале, но следующие запросы идут через него', async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      throw new TypeError('Network request failed');
    }) as typeof fetch;
    const api = new ApiClient({
      baseUrl: 'https://a.test/api/v1',
      mirrors: ['https://b.test/api/v1'],
      fetch: fetchImpl,
    });
    await expect(api.post('/x', { a: 1 }, { auth: 'none' })).rejects.toBeInstanceOf(NetworkError);
    expect(calls).toEqual(['https://a.test/api/v1/x']);
    expect(api.activeBaseUrl).toBe('https://b.test/api/v1');
  });
});
