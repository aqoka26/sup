import { describe, expect, it } from 'vitest';
import {
  ApiClient,
  ApiRequestError,
  NetworkError,
  SessionExpiredError,
} from '../src/core/api/client';
import {
  SessionManager,
  type SecureKeyValue,
  type SessionTokensResponse,
} from '../src/core/auth/session';

class MemoryStore implements SecureKeyValue {
  map = new Map<string, string>();
  async get(k: string) {
    return this.map.get(k) ?? null;
  }
  async set(k: string, v: string) {
    this.map.set(k, v);
  }
  async delete(k: string) {
    this.map.delete(k);
  }
}

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let n = 0;
function tokens(isGuest = true): SessionTokensResponse {
  n++;
  return {
    accessToken: `access-${n}`,
    accessTokenExpiresIn: 900,
    refreshToken: `refresh-${n}`.padEnd(40, 'x'),
    refreshTokenExpiresAt: '2027-02-01T00:00:00.000Z',
    user: { id: 'u1', roles: ['user'], isGuest, email: null, emailVerified: false },
  };
}

function setup(handler: Handler, nowMs = Date.parse('2026-11-27T09:00:00Z')) {
  const calls: { url: string; init: RequestInit }[] = [];
  const clock = { ms: nowMs };
  const api = new ApiClient({
    baseUrl: 'https://api.test/api/v1/',
    fetch: async (input, init) => {
      const url = String(input);
      calls.push({ url, init: init ?? {} });
      return handler(url, init ?? {});
    },
  });
  const storage = new MemoryStore();
  const session = new SessionManager(api, storage, { platform: 'android' }, () => clock.ms);
  return { api, storage, session, calls, clock };
}

const auth = (init: RequestInit) => (init.headers as Record<string, string>).Authorization;

describe('SessionManager', () => {
  it('signs in as guest and persists tokens in secure storage', async () => {
    const { session, storage, calls } = setup(() => json(201, tokens()));
    const s = await session.signInGuest();
    expect(calls[0]!.url).toBe('https://api.test/api/v1/auth/guest');
    expect(auth(calls[0]!.init)).toBeUndefined();
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ platform: 'android' });
    expect(s.user.isGuest).toBe(true);
    expect(JSON.parse([...storage.map.values()][0]!)).toMatchObject({ accessToken: s.accessToken });
  });

  it('restores a saved session and drops one whose refresh token expired', async () => {
    const a = setup(() => json(201, tokens()));
    await a.session.signInGuest();
    const b = setup(() => json(500, {}));
    b.storage.map = a.storage.map;
    expect(await b.session.load()).not.toBeNull();
    b.clock.ms = Date.parse('2027-03-01T00:00:00Z');
    expect(await b.session.load()).toBeNull();
    expect(b.storage.map.size).toBe(0);
  });

  it('refreshes an expiring access token once for concurrent requests', async () => {
    const { session, api, calls, clock } = setup((url, init) => {
      if (url.endsWith('/auth/guest')) return json(201, tokens());
      if (url.endsWith('/auth/refresh')) return json(200, tokens());
      return json(200, { ok: true, auth: auth(init) });
    });
    await session.signInGuest();
    clock.ms += 15 * 60_000;
    const results = await Promise.all([
      api.get<{ auth: string }>('/users/me'),
      api.get<{ auth: string }>('/users/me'),
    ]);
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh'))).toHaveLength(1);
    expect(results[0]!.auth).toBe(`Bearer ${session.current!.accessToken}`);
  });

  it('retries a request once with a fresh token after 401', async () => {
    let first = true;
    const { session, api, calls } = setup((url) => {
      if (url.endsWith('/auth/guest')) return json(201, tokens());
      if (url.endsWith('/auth/refresh')) return json(200, tokens());
      if (first) {
        first = false;
        return json(401, {
          error: { code: 'TOKEN_EXPIRED', message: 'x', request_id: 'r', retryable: false },
        });
      }
      return json(200, { ok: true });
    });
    await session.signInGuest();
    expect(await api.get('/users/me')).toEqual({ ok: true });
    expect(calls.map((c) => c.url.split('/v1')[1])).toEqual([
      '/auth/guest',
      '/users/me',
      '/auth/refresh',
      '/users/me',
    ]);
  });

  it('signs out locally when the refresh token is rejected', async () => {
    const { session, api, storage } = setup((url) => {
      if (url.endsWith('/auth/guest')) return json(201, tokens());
      return json(401, {
        error: { code: 'UNAUTHORIZED', message: 'x', request_id: 'r', retryable: false },
      });
    });
    const events: (string | null)[] = [];
    await session.signInGuest();
    session.subscribe((s) => events.push(s ? 'in' : 'out'));
    await expect(api.get('/users/me')).rejects.toBeInstanceOf(SessionExpiredError);
    expect(session.current).toBeNull();
    expect(storage.map.size).toBe(0);
    expect(events).toEqual(['out']);
  });

  it('keeps the session when refresh fails because of the network', async () => {
    const { session, clock } = setup((url) => {
      if (url.endsWith('/auth/guest')) return json(201, tokens());
      throw new TypeError('Network request failed');
    });
    await session.signInGuest();
    clock.ms += 20 * 60_000;
    await expect(session.getAccessToken()).rejects.toBeInstanceOf(NetworkError);
    expect(session.current).not.toBeNull();
  });

  it('registers a guest with the guest token so the server keeps its data', async () => {
    const { session, calls } = setup((url) =>
      url.endsWith('/auth/guest') ? json(201, tokens()) : json(201, tokens(false)),
    );
    const guest = await session.signInGuest();
    await session.registerWithEmail({ email: 'a@b.co', password: 'correct-horse-battery' });
    expect(auth(calls[1]!.init)).toBe(`Bearer ${guest.accessToken}`);
    expect(session.current!.user.isGuest).toBe(false);
  });

  it('surfaces API errors with code and message', async () => {
    const { session } = setup(() =>
      json(401, {
        error: {
          code: 'INVALID_CREDENTIALS',
          message: 'Неверный email или пароль',
          request_id: 'r',
          retryable: false,
        },
      }),
    );
    const err = await session
      .loginWithEmail({ email: 'a@b.co', password: 'x' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err).toMatchObject({ code: 'INVALID_CREDENTIALS', status: 401 });
  });
});
