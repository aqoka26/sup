import { afterEach, describe, expect, it, vi } from 'vitest';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('клиент API панели', () => {
  it('обновляет просроченный токен и повторяет запрос', async () => {
    const calls: { url: string; auth: string | null }[] = [];
    const responses = [
      json(200, { accessToken: 'a1', refreshToken: 'r1' }),
      json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired' } }),
      json(200, { accessToken: 'a2', refreshToken: 'r2' }),
      json(200, { ok: true }),
    ];
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      calls.push({ url, auth: new Headers(init?.headers).get('Authorization') });
      return Promise.resolve(responses.shift()!);
    });
    const m = await import('../src/lib/api');
    await m.login('a@b.c', 'pw');
    expect(m.isSignedIn()).toBe(true);
    await expect(m.get<{ ok: boolean }>('/admin/me')).resolves.toEqual({ ok: true });
    expect(calls.map((c) => c.url.replace(m.API_URL, ''))).toEqual([
      '/auth/email/login',
      '/admin/me',
      '/auth/refresh',
      '/admin/me',
    ]);
    expect(calls[1]!.auth).toBe('Bearer a1');
    expect(calls[3]!.auth).toBe('Bearer a2');
  });

  it('неверный код MFA не разлогинивает, другой 401 — разлогинивает', async () => {
    const responses = [
      json(200, { accessToken: 'a1', refreshToken: 'r1' }),
      json(401, { error: { code: 'MFA_INVALID', message: 'Неверный код' } }),
      json(401, { error: { code: 'UNAUTHORIZED', message: 'nope' } }),
    ];
    vi.stubGlobal('fetch', () => Promise.resolve(responses.shift()!));
    const m = await import('../src/lib/api');
    await m.login('a@b.c', 'pw');
    await expect(m.api('POST', '/admin/mfa/verify', { code: '000000' })).rejects.toMatchObject({
      status: 401,
      code: 'MFA_INVALID',
    });
    expect(m.isSignedIn()).toBe(true);
    await expect(m.get('/admin/me')).rejects.toBeInstanceOf(m.ApiError);
    expect(m.isSignedIn()).toBe(false);
  });

  it('форматирует стоимость', async () => {
    const { usd } = await import('../src/lib/api');
    expect(usd(1234)).toBe('$0.0012');
    expect(usd(2_500_000)).toBe('$2.50');
  });
});
