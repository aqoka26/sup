import { afterEach, describe, expect, it, vi } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import type { Env } from '../src/env';
import { nutritionCheck } from '../src/routes/admin/content';
import { base32Encode, totpCode, totpStep, verifyTotp } from '../src/security/totp';
import { call, registered } from './helpers';

const DB = (env as unknown as Env).DB;

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function grant(userId: string, ...roles: string[]) {
  await DB.batch(
    roles.map((r) =>
      DB.prepare(
        'INSERT OR IGNORE INTO user_roles (user_id, role, created_at) VALUES (?, ?, ?)',
      ).bind(userId, r, new Date().toISOString()),
    ),
  );
}

/** Персонал с включённой двухфакторной проверкой: возвращает токен и секрет. */
async function staff(...roles: string[]) {
  const u = await registered();
  await grant(u.user.id, ...roles);
  const setup = await call('/admin/mfa/setup', { token: u.accessToken, body: {} });
  expect(setup.status).toBe(200);
  const secret = setup.json.secret as string;
  const code = await totpCode(secret, totpStep(Date.now()));
  const en = await call('/admin/mfa/enable', { token: u.accessToken, body: { code } });
  expect(en.status).toBe(200);
  return { ...u, secret };
}

describe('TOTP', () => {
  it('matches the RFC 6238 SHA-1 test vector and rejects replays', async () => {
    const secret = base32Encode(new TextEncoder().encode('12345678901234567890'));
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    // RFC 6238: T = 59 с → 94287082 (8 цифр), последние 6 — 287082.
    expect(await totpCode(secret, 1)).toBe('287082');
    expect(await verifyTotp(secret, '287082', 59_000, 0)).toBe(1);
    expect(await verifyTotp(secret, '287082', 59_000, 1)).toBeNull();
    expect(await verifyTotp(secret, '000000', 59_000, 0)).toBeNull();
    expect(await verifyTotp(secret, 'abc', 59_000, 0)).toBeNull();
  });
});

describe('admin access', () => {
  it('requires a staff role and a TOTP-verified session', async () => {
    const plain = await registered();
    expect((await call('/admin/me', { token: plain.accessToken })).status).toBe(403);

    const u = await registered();
    await grant(u.user.id, 'admin');
    const me = await call('/admin/me', { token: u.accessToken });
    expect(me.json).toMatchObject({ level: 'admin', mfaEnabled: false, mfaVerified: false });
    const blocked = await call('/admin/dashboard', { token: u.accessToken });
    expect(blocked.status).toBe(403);
    expect(blocked.json.error.code).toBe('MFA_REQUIRED');

    const setup = await call('/admin/mfa/setup', { token: u.accessToken, body: {} });
    expect(setup.json.otpauthUri).toContain('otpauth://totp/');
    const bad = await call('/admin/mfa/enable', { token: u.accessToken, body: { code: '000000' } });
    expect(bad.status).toBe(401);
    const code = await totpCode(setup.json.secret, totpStep(Date.now()));
    expect((await call('/admin/mfa/enable', { token: u.accessToken, body: { code } })).status).toBe(
      200,
    );
    // Тот же код второй раз не принимается.
    const replay = await call('/admin/mfa/verify', { token: u.accessToken, body: { code } });
    expect(replay.json.error.code).toBe('MFA_INVALID');
    // Повторная настройка после включения запрещена.
    expect((await call('/admin/mfa/setup', { token: u.accessToken, body: {} })).status).toBe(409);

    const dash = await call('/admin/dashboard', { token: u.accessToken });
    expect(dash.status).toBe(200);
    expect(dash.json.users.total).toBeGreaterThan(0);
    expect(dash.json.ai.today).toHaveProperty('costUsd');
    const health = await call('/admin/health', { token: u.accessToken });
    expect(health.json.d1.ok).toBe(true);
    expect(health.json.kv.ok).toBe(true);

    // Обновление токена сохраняет проверку (та же цепочка сессий).
    const refreshed = await call('/auth/refresh', { body: { refreshToken: u.refreshToken } });
    expect(refreshed.status).toBe(200);
    expect((await call('/admin/dashboard', { token: refreshed.json.accessToken })).status).toBe(
      200,
    );

    // Новая сессия того же человека снова требует код.
    const login = await call('/auth/email/login', {
      body: { email: u.email, password: u.password },
    });
    const fresh = await call('/admin/dashboard', { token: login.json.accessToken });
    expect(fresh.json.error.code).toBe('MFA_REQUIRED');
  });

  it('separates moderator, admin and owner permissions and writes the audit log', async () => {
    const mod = await staff('moderator');
    const admin = await staff('admin');
    const owner = await staff('owner');
    const target = await registered();

    expect((await call('/admin/users', { token: mod.accessToken })).status).toBe(403);
    expect((await call('/admin/content/exercises', { token: mod.accessToken })).status).toBe(200);

    const found = await call(`/admin/users?q=${encodeURIComponent(target.email)}`, {
      token: admin.accessToken,
    });
    expect(found.json.items).toHaveLength(1);
    const detail = await call(`/admin/users/${target.user.id}`, { token: admin.accessToken });
    expect(detail.json).toMatchObject({ email: target.email, status: 'active', roles: ['user'] });
    expect(detail.json.counts).toHaveProperty('food_entries');

    // Админ не может назначать роли; владелец может.
    const denied = await call(`/admin/users/${target.user.id}/roles`, {
      token: admin.accessToken,
      method: 'PUT',
      body: { roles: ['moderator'] },
    });
    expect(denied.status).toBe(403);
    const ok = await call(`/admin/users/${target.user.id}/roles`, {
      token: owner.accessToken,
      method: 'PUT',
      body: { roles: ['moderator'] },
    });
    expect(ok.json.roles.sort()).toEqual(['moderator', 'user']);
    // Админ не блокирует равного/старшего (теперь цель — модератор, это младше: можно).
    await call(`/admin/users/${target.user.id}/roles`, {
      token: owner.accessToken,
      method: 'PUT',
      body: { roles: [] },
    });
    const ownerBlock = await call(`/admin/users/${owner.user.id}/status`, {
      token: admin.accessToken,
      method: 'PATCH',
      body: { status: 'blocked' },
    });
    expect(ownerBlock.status).toBe(403);

    const block = await call(`/admin/users/${target.user.id}/status`, {
      token: admin.accessToken,
      method: 'PATCH',
      body: { status: 'blocked', reason: 'тест' },
    });
    expect(block.json.status).toBe('blocked');
    expect((await call('/me', { token: target.accessToken })).status).toBeGreaterThanOrEqual(401);

    const limits = await call(`/admin/users/${target.user.id}/limits`, {
      token: admin.accessToken,
      method: 'PUT',
      body: {
        limits: {
          dailyRequests: 5,
          dailyPhotoAnalyses: null,
          dailyVideoAnalyses: 0,
          dailyBudgetMicros: null,
          monthlyBudgetMicros: null,
        },
      },
    });
    expect(limits.status).toBe(200);

    const log = await call('/admin/audit', { token: admin.accessToken });
    const actions = (log.json.items as { action: string }[]).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['user.roles', 'user.block', 'user.limits']));
    expect((await call('/admin/audit', { token: mod.accessToken })).status).toBe(403);
  });

  it('deletes an account on request only with the matching email', async () => {
    const admin = await staff('admin');
    const target = await registered();
    const wrong = await call(`/admin/users/${target.user.id}/delete`, {
      token: admin.accessToken,
      body: { confirmEmail: 'other@example.test' },
    });
    expect(wrong.status).toBe(400);
    const del = await call(`/admin/users/${target.user.id}/delete`, {
      token: admin.accessToken,
      body: { confirmEmail: target.email.toUpperCase() },
    });
    expect(del.json.deleted).toBe(true);
    expect(
      await DB.prepare('SELECT 1 AS x FROM users WHERE id = ?').bind(target.user.id).first(),
    ).toBeNull();
  });
});

describe('admin content', () => {
  const exercise = {
    nameRu: 'Тестовый жим',
    nameEn: 'Test press',
    descriptionRu: null,
    descriptionEn: null,
    primaryMuscleId: 'chest',
    secondaryMuscleIds: ['triceps'],
    equipmentIds: ['barbell'],
    exerciseType: 'strength',
    loadType: 'external',
    bodyweightFactor: null,
    difficulty: 'beginner',
    movementPattern: 'push',
    bodyPosition: 'lying',
    unilateral: false,
    locations: ['gym'],
    steps: ['Лечь на скамью', 'Выжать штангу'],
    tracking: 'reps',
    breathingRu: null,
    commonMistakes: [],
    precautions: [],
  };

  it('creates a draft, publishes it into the app catalog and rejects stale edits', async () => {
    const mod = await staff('moderator');
    const muscles = await call('/admin/content/reference', { token: mod.accessToken });
    expect(muscles.json.muscles.length).toBeGreaterThan(5);

    const bad = await call('/admin/content/exercises', {
      token: mod.accessToken,
      body: { ...exercise, primaryMuscleId: 'no_such_muscle' },
    });
    expect(bad.status).toBe(400);

    const created = await call('/admin/content/exercises', {
      token: mod.accessToken,
      body: exercise,
    });
    expect(created.status).toBe(201);
    const id = created.json.id as string;
    const user = await registered();
    const before = await call('/catalog/training', { token: user.accessToken });
    expect(before.json.exercises.some((e: { id: string }) => e.id === id)).toBe(false);

    const pub = await call(`/admin/content/exercises/${id}/status`, {
      token: mod.accessToken,
      body: { status: 'published' },
    });
    expect(pub.json.status).toBe('published');
    const after = await call('/catalog/training', { token: user.accessToken });
    expect(after.json.version).not.toBe(before.json.version);
    const ex = after.json.exercises.find((e: { id: string }) => e.id === id);
    expect(ex).toMatchObject({ nameRu: 'Тестовый жим', equipmentIds: ['barbell'] });

    const full = await call(`/admin/content/exercises/${id}`, { token: mod.accessToken });
    expect(full.json.secondaryMuscleIds).toEqual(['triceps']);
    const v = full.json.version as number;
    const edit = await call(`/admin/content/exercises/${id}`, {
      token: mod.accessToken,
      method: 'PUT',
      body: { ...exercise, nameEn: 'Test bench press', version: v },
    });
    expect(edit.json.version).toBe(v + 1);
    const stale = await call(`/admin/content/exercises/${id}`, {
      token: mod.accessToken,
      method: 'PUT',
      body: { ...exercise, version: v },
    });
    expect(stale.status).toBe(409);
  });

  it('checks product nutrition consistency', async () => {
    expect(nutritionCheck({ calories: 100, protein_g: 10, fat_g: 2, carbs_g: 10 })).toEqual([]);
    expect(nutritionCheck({ calories: 400, protein_g: 10, fat_g: 2, carbs_g: 10 })[0]).toContain(
      'не сходятся',
    );
    expect(nutritionCheck({ calories: null, protein_g: 60, fat_g: 30, carbs_g: 20 })).toEqual([
      'Калорийность неизвестна',
      'Сумма БЖУ больше 100 г',
    ]);
    const mod = await staff('moderator');
    const list = await call('/admin/content/products?q=гречка', { token: mod.accessToken });
    expect(list.status).toBe(200);
    expect(list.json.items[0]).toHaveProperty('check');
  });
});

describe('admin AI settings', () => {
  it('versions prompts, applies the active one to the coach and rolls back', async () => {
    const admin = await staff('admin');
    const content = `Ты тестовый тренер. ${'Отвечай кратко. '.repeat(5)}`;
    const created = await call('/admin/ai/prompts/FITNESS_COACH', {
      token: admin.accessToken,
      body: { content },
    });
    expect(created.status).toBe(201);
    const version = created.json.version as number;
    const act = await call('/admin/ai/prompts/FITNESS_COACH/activate', {
      token: admin.accessToken,
      body: { version },
    });
    expect(act.json.activeVersion).toBe(version);
    const listed = await call('/admin/ai/prompts', { token: admin.accessToken });
    expect(
      listed.json.items.find((p: { key: string }) => p.key === 'FITNESS_COACH').activeVersion,
    ).toBe(version);

    const bodies: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      bodies.push(String(init?.body ?? ''));
      return new Response(
        `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'Ок' }] }, finishReason: 'STOP' }] })}\r\n\r\n`,
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    });
    const u = await registered();
    await call('/ai/consents', {
      token: u.accessToken,
      body: { type: 'ai_processing', granted: true },
    });
    const conv = await call('/ai/conversations', { token: u.accessToken, body: {} });
    const worker = (exports as unknown as { default: Fetcher }).default;
    const r = await worker.fetch(
      new Request(`https://api.test/api/v1/ai/conversations/${conv.json.id as string}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${u.accessToken}`,
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.210',
        },
        body: JSON.stringify({ text: 'Привет' }),
      }),
    );
    expect(r.status).toBe(200);
    await r.text();
    expect(bodies[0]).toContain('Ты тестовый тренер');

    await call('/admin/ai/prompts/FITNESS_COACH/activate', {
      token: admin.accessToken,
      body: { version: null },
    });
    const after = await call('/admin/ai/prompts', { token: admin.accessToken });
    expect(
      after.json.items.find((p: { key: string }) => p.key === 'FITNESS_COACH').activeVersion,
    ).toBeNull();
  });

  it('updates limits, models and the kill switch', async () => {
    const admin = await staff('admin');
    const limits = {
      dailyRequests: 50,
      dailyPhotoAnalyses: 10,
      dailyVideoAnalyses: 2,
      dailyBudgetMicros: 100_000,
      monthlyBudgetMicros: 1_000_000,
      maxConcurrentJobs: 2,
    };
    expect(
      (await call('/admin/ai/limits', { token: admin.accessToken, method: 'PUT', body: limits }))
        .status,
    ).toBe(200);
    const model = await call('/admin/ai/models/chat', {
      token: admin.accessToken,
      method: 'PUT',
      body: {
        modelId: 'gemini-flash-latest',
        inputPriceMicros: 300_000,
        outputPriceMicros: 2_500_000,
        enabled: true,
      },
    });
    expect(model.status).toBe(200);
    await call('/admin/ai/kill-switch', {
      token: admin.accessToken,
      method: 'PUT',
      body: { enabled: true },
    });
    const s = await call('/admin/ai/settings', { token: admin.accessToken });
    expect(s.json).toMatchObject({ killSwitch: true, limits });
    await call('/admin/ai/kill-switch', {
      token: admin.accessToken,
      method: 'PUT',
      body: { enabled: false },
    });
    const usage = await call('/admin/ai/usage?days=7', { token: admin.accessToken });
    expect(usage.json).toHaveProperty('byFeature');
  });
});
