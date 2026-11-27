import { describe, expect, it } from 'vitest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { verifyGoogleIdToken } from '../src/auth/google';
import { ApiError } from '../src/errors';
import { call, change, guest, registered, uuid } from './helpers';

describe('platform', () => {
  it('health endpoint responds', async () => {
    const r = await call('/health');
    expect(r.status).toBe(200);
    expect(r.json.status).toBe('ok');
  });
  it('uses the standard error envelope with request id and no stack trace', async () => {
    const r = await call('/nope');
    expect(r.status).toBe(404);
    expect(r.json.error).toMatchObject({ code: 'NOT_FOUND', retryable: false });
    expect(r.json.error.request_id).toBe(r.headers.get('X-Request-Id'));
    expect(JSON.stringify(r.json)).not.toMatch(/at\s+\w+\s+\(/);
  });
  it('requires authentication for user routes', async () => {
    expect((await call('/users/me')).status).toBe(401);
    expect((await call('/users/me', { token: 'garbage.token.value' })).status).toBe(401);
  });
  it('rejects malformed JSON and invalid payloads', async () => {
    const r = await call('/auth/email/register', {
      body: { email: 'not-an-email', password: 'x' },
    });
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('guest mode', () => {
  it('creates a local-first guest account with a profile', async () => {
    const g = await guest();
    const me = await call('/users/me', { token: g.accessToken });
    expect(me.status).toBe(200);
    expect(me.json.user.isGuest).toBe(true);
    expect(me.json.user.roles).toEqual(['guest']);
    expect(me.json.profile.version).toBe(1);
    expect(me.json.activeGoal).toBeNull();
  });

  it('keeps guest data when the guest registers (data migration)', async () => {
    const g = await guest();
    const waterId = uuid();
    const push = await call('/sync/push', {
      token: g.accessToken,
      body: {
        changes: [
          change('water_entries', waterId, {
            localDate: '2026-11-27',
            amountMl: 250,
            consumedAt: '2026-11-27T10:00:00.000Z',
          }),
        ],
      },
    });
    expect(push.json.results[0].status).toBe('applied');

    const reg = await call('/auth/email/register', {
      token: g.accessToken,
      body: {
        email: `guest-${uuid().slice(0, 8)}@example.test`,
        password: 'correct horse battery staple',
      },
    });
    expect(reg.status).toBe(201);
    expect(reg.json.upgradedGuest).toBe(true);
    expect(reg.json.user.id).toBe(g.user.id);
    expect(reg.json.user.isGuest).toBe(false);

    const pull = await call('/sync/pull?cursor=0', { token: reg.json.accessToken });
    expect(pull.json.records.some((r: { entityId: string }) => r.entityId === waterId)).toBe(true);
  });
});

describe('email auth and sessions', () => {
  it('logs in with the right password only', async () => {
    const u = await registered();
    expect(
      (await call('/auth/email/login', { body: { email: u.email, password: u.password } })).status,
    ).toBe(200);
    const bad = await call('/auth/email/login', {
      body: { email: u.email, password: 'wrong password!!' },
    });
    expect(bad.status).toBe(401);
    expect(bad.json.error.code).toBe('INVALID_CREDENTIALS');
    const unknown = await call('/auth/email/login', {
      body: { email: 'nobody@example.test', password: 'whatever123' },
    });
    expect(unknown.json.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects duplicate emails case-insensitively', async () => {
    const u = await registered();
    const r = await call('/auth/email/register', {
      body: { email: u.email.toUpperCase(), password: 'another long password' },
    });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('EMAIL_TAKEN');
  });

  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const u = await registered();
    const r1 = await call('/auth/refresh', { body: { refreshToken: u.refreshToken } });
    expect(r1.status).toBe(200);
    expect(r1.json.refreshToken).not.toBe(u.refreshToken);
    // Повторное использование старого токена — признак кражи.
    expect((await call('/auth/refresh', { body: { refreshToken: u.refreshToken } })).status).toBe(
      401,
    );
    // Вся цепочка отозвана, включая новый токен и его access-токен.
    expect(
      (await call('/auth/refresh', { body: { refreshToken: r1.json.refreshToken } })).status,
    ).toBe(401);
    expect((await call('/users/me', { token: r1.json.accessToken })).status).toBe(401);
  });

  it('logout revokes the current session', async () => {
    const u = await registered();
    expect((await call('/auth/logout', { token: u.accessToken, method: 'POST' })).status).toBe(204);
    expect((await call('/users/me', { token: u.accessToken })).status).toBe(401);
  });

  it('lists sessions and revokes another device', async () => {
    const u = await registered();
    const second = await call('/auth/email/login', {
      body: { email: u.email, password: u.password, deviceName: 'Tablet' },
    });
    const list = await call('/auth/sessions', { token: u.accessToken });
    expect(list.json.sessions).toHaveLength(2);
    const other = list.json.sessions.find((s: { current: boolean }) => !s.current);
    expect(
      (await call(`/auth/sessions/${other.id}`, { token: u.accessToken, method: 'DELETE' })).status,
    ).toBe(204);
    expect((await call('/users/me', { token: second.json.accessToken })).status).toBe(401);
  });

  it('cannot revoke another user session (IDOR)', async () => {
    const a = await registered();
    const b = await registered();
    const aSessions = await call('/auth/sessions', { token: a.accessToken });
    const r = await call(`/auth/sessions/${aSessions.json.sessions[0].id}`, {
      token: b.accessToken,
      method: 'DELETE',
    });
    expect(r.status).toBe(404);
    expect((await call('/users/me', { token: a.accessToken })).status).toBe(200);
  });

  it('rate-limits repeated login attempts from one IP', async () => {
    const ip = '203.0.113.77';
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (
        await call('/auth/email/login', {
          ip,
          body: { email: 'x@example.test', password: 'wrong password' },
        })
      ).status;
    }
    expect(last).toBe(429);
  });
});

describe('Google ID token verification', () => {
  const clientId = 'test-client-id.apps.googleusercontent.com';
  async function setup() {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
    const keySet = createLocalJWKSet({ keys: [jwk] });
    const sign = (
      claims: Record<string, unknown>,
      opts: { iss?: string; aud?: string; exp?: string } = {},
    ) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(opts.iss ?? 'https://accounts.google.com')
        .setAudience(opts.aud ?? clientId)
        .setSubject('google-sub-1')
        .setIssuedAt()
        .setExpirationTime(opts.exp ?? '10m')
        .sign(privateKey);
    return { keySet, sign };
  }

  it('accepts a valid token and extracts identity', async () => {
    const { keySet, sign } = await setup();
    const token = await sign({
      email: 'A@Example.com',
      email_verified: true,
      name: 'Тест',
      nonce: 'n'.repeat(16),
    });
    const id = await verifyGoogleIdToken(token, [clientId], { keySet, nonce: 'n'.repeat(16) });
    expect(id).toEqual({
      sub: 'google-sub-1',
      email: 'a@example.com',
      emailVerified: true,
      name: 'Тест',
    });
  });

  it.each([
    ['wrong audience', { aud: 'someone-else' }],
    ['wrong issuer', { iss: 'https://evil.example' }],
    ['expired', { exp: '-5m' }],
  ])('rejects %s', async (_name, opts) => {
    const { keySet, sign } = await setup();
    await expect(
      verifyGoogleIdToken(await sign({}, opts), [clientId], { keySet }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it('rejects a nonce mismatch and a foreign signature', async () => {
    const { keySet, sign } = await setup();
    await expect(
      verifyGoogleIdToken(await sign({ nonce: 'a'.repeat(16) }), [clientId], {
        keySet,
        nonce: 'b'.repeat(16),
      }),
    ).rejects.toThrow();
    const other = await setup();
    await expect(
      verifyGoogleIdToken(await other.sign({}), [clientId], { keySet }),
    ).rejects.toThrow();
  });

  it('route rejects an invalid Google token', async () => {
    const r = await call('/auth/google', { body: { idToken: 'x'.repeat(40) } });
    expect(r.status).toBe(401);
  });
});
