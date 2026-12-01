import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import type { Env } from '../src/env';
import { call, registered } from './helpers';

const DB = (env as unknown as Env).DB;

describe('public support form', () => {
  it('stores an anonymous request with a contact email and links signed-in users', async () => {
    const anon = await call('/public/support', {
      body: {
        kind: 'account_deletion',
        message: 'Прошу удалить аккаунт, пароль забыл',
        contactEmail: 'Lost@Example.com',
      },
    });
    expect(anon.status).toBe(201);
    const row = await DB.prepare('SELECT * FROM support_feedback WHERE id = ?')
      .bind(anon.json.id)
      .first<{ kind: string; contact_email: string; user_id: string | null; status: string }>();
    expect(row).toMatchObject({
      kind: 'account_deletion',
      contact_email: 'lost@example.com',
      user_id: null,
      status: 'open',
    });

    const u = await registered();
    const linked = await call('/public/support', {
      token: u.accessToken,
      body: { kind: 'bug', message: 'Не грузится каталог' },
    });
    expect(linked.status).toBe(201);
    const r2 = await DB.prepare('SELECT user_id FROM support_feedback WHERE id = ?')
      .bind(linked.json.id)
      .first<{ user_id: string }>();
    expect(r2?.user_id).toBe(u.user.id);
  });

  it('requires a way to answer, rejects junk and quietly drops bots', async () => {
    expect((await call('/public/support', { body: { kind: 'other', message: 'hi' } })).status).toBe(
      400,
    );
    expect(
      (
        await call('/public/support', {
          body: { kind: 'other', message: 'hi', contactEmail: 'nope' },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('/public/support', {
          body: { kind: 'spam', message: 'x', contactEmail: 'a@b.co' },
        })
      ).status,
    ).toBe(400);
    const before = await DB.prepare('SELECT count(*) AS n FROM support_feedback').first<{
      n: number;
    }>();
    const bot = await call('/public/support', {
      body: {
        kind: 'other',
        message: 'buy now',
        contactEmail: 'bot@spam.co',
        website: 'http://spam',
      },
    });
    expect(bot.status).toBe(202);
    const after = await DB.prepare('SELECT count(*) AS n FROM support_feedback').first<{
      n: number;
    }>();
    expect(after?.n).toBe(before?.n);
  });

  it('is rate limited per IP', async () => {
    const ip = '203.0.113.77';
    const send = () =>
      call('/public/support', {
        ip,
        body: { kind: 'other', message: 'test', contactEmail: 'r@l.co' },
      });
    for (let i = 0; i < 5; i++) expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(429);
  });
});

describe('legal acceptance at sign-in', () => {
  it('records terms and privacy consent once per document version', async () => {
    const email = `legal-${crypto.randomUUID().slice(0, 8)}@example.com`;
    const password = 'correct horse battery';
    const reg = await call('/auth/email/register', {
      body: { email, password, platform: 'android', acceptedTerms: '1.0' },
    });
    expect(reg.status).toBe(201);
    const login = await call('/auth/email/login', {
      body: { email, password, acceptedTerms: '1.0' },
    });
    expect(login.status).toBe(200);
    const { results } = await DB.prepare(
      'SELECT consent_type, document_version, granted FROM user_consents WHERE user_id = ? ORDER BY consent_type',
    )
      .bind(reg.json.user.id)
      .all();
    expect(results).toEqual([
      { consent_type: 'privacy_policy', document_version: '1.0', granted: 1 },
      { consent_type: 'terms', document_version: '1.0', granted: 1 },
    ]);
    expect(
      (await call('/auth/email/login', { body: { email, password, acceptedTerms: 'latest' } }))
        .status,
    ).toBe(400);
  });
});
