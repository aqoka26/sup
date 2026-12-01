import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { ApiError } from '../../errors';
import { audit, rank, requireMfa, requireMinRole } from '../../middleware/admin';
import { byUser, rateLimit } from '../../middleware/rate-limit';
import {
  decryptSecret,
  encryptSecret,
  newTotpSecret,
  otpauthUri,
  verifyTotp,
} from '../../security/totp';
import { parseJson, parseQuery } from '../../validation/validate';

const codeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
});

async function mfaRow(db: D1Database, userId: string) {
  return db
    .prepare('SELECT secret_enc, enabled, last_step FROM user_mfa WHERE user_id = ?')
    .bind(userId)
    .first<{ secret_enc: string; enabled: number; last_step: number }>();
}

/** Проверяет код и запоминает шаг (защита от повторного использования кода). */
async function checkCode(
  env: AppEnv['Bindings'],
  userId: string,
  code: string,
  requireEnabled: boolean,
): Promise<void> {
  const row = await mfaRow(env.DB, userId);
  if (!row || (requireEnabled && row.enabled !== 1)) throw new ApiError('MFA_REQUIRED');
  const secret = await decryptSecret(env.AUTH_SECRET, row.secret_enc);
  const step = await verifyTotp(secret, code, Date.now(), row.last_step);
  if (step === null) throw new ApiError('MFA_INVALID');
  const res = await env.DB.prepare(
    'UPDATE user_mfa SET last_step = ?, enabled = 1, updated_at = ? WHERE user_id = ? AND last_step < ?',
  )
    .bind(step, new Date().toISOString(), userId, step)
    .run();
  if (!res.meta.changes) throw new ApiError('MFA_INVALID');
}

const markSession = (db: D1Database, sessionId: string) =>
  db
    .prepare('UPDATE sessions SET mfa_verified_at = ? WHERE id = ?')
    .bind(new Date().toISOString(), sessionId)
    .run();

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

/** Вход в панель: профиль персонала и двухфакторная проверка. Без requireMfa. */
export const adminAuthRoutes = new Hono<AppEnv>()
  .get('/me', async (c) => {
    const u = c.get('user');
    const [user, mfa, session] = await Promise.all([
      c.env.DB.prepare('SELECT email FROM users WHERE id = ?')
        .bind(u.id)
        .first<{ email: string | null }>(),
      mfaRow(c.env.DB, u.id),
      c.env.DB.prepare('SELECT mfa_verified_at FROM sessions WHERE id = ?')
        .bind(u.sessionId)
        .first<{ mfa_verified_at: string | null }>(),
    ]);
    const verifiedAt = session?.mfa_verified_at ?? null;
    return c.json({
      id: u.id,
      email: user?.email ?? null,
      roles: u.roles,
      level: (['none', 'moderator', 'admin', 'owner'] as const)[rank(u.roles)],
      mfaEnabled: mfa?.enabled === 1,
      mfaVerified:
        mfa?.enabled === 1 &&
        verifiedAt !== null &&
        Date.now() - Date.parse(verifiedAt) < 12 * 3600_000,
    });
  })
  /** Новый секрет TOTP; доступно, пока двухфакторная проверка не включена. */
  .post('/mfa/setup', rateLimit('admin-mfa-setup', 5, 3600, byUser), async (c) => {
    const u = c.get('user');
    const existing = await mfaRow(c.env.DB, u.id);
    if (existing?.enabled === 1)
      throw new ApiError('CONFLICT', 'Двухфакторная проверка уже включена');
    const secret = newTotpSecret();
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `INSERT INTO user_mfa (user_id, secret_enc, enabled, last_step, created_at, updated_at)
       VALUES (?, ?, 0, 0, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET secret_enc = excluded.secret_enc, last_step = 0, updated_at = excluded.updated_at`,
    )
      .bind(u.id, await encryptSecret(c.env.AUTH_SECRET, secret), now, now)
      .run();
    const email = await c.env.DB.prepare('SELECT email FROM users WHERE id = ?')
      .bind(u.id)
      .first<{ email: string | null }>();
    return c.json({ secret, otpauthUri: otpauthUri(secret, email?.email ?? u.id) });
  })
  /** Первый код подтверждает настройку и сразу отмечает сессию. */
  .post('/mfa/enable', rateLimit('admin-mfa', 10, 600, byUser), async (c) => {
    const { code } = await parseJson(c, codeSchema);
    const u = c.get('user');
    await checkCode(c.env, u.id, code, false);
    await markSession(c.env.DB, u.sessionId);
    await audit(c, 'mfa.enable', { type: 'user', id: u.id });
    return c.json({ mfaEnabled: true, mfaVerified: true });
  })
  .post('/mfa/verify', rateLimit('admin-mfa', 10, 600, byUser), async (c) => {
    const { code } = await parseJson(c, codeSchema);
    const u = c.get('user');
    await checkCode(c.env, u.id, code, true);
    await markSession(c.env.DB, u.sessionId);
    await audit(c, 'mfa.verify', { type: 'session', id: u.sessionId });
    return c.json({ mfaVerified: true });
  });

/** Сводка, состояние системы, журнал, флаги, обратная связь. Только после TOTP. */
export const adminCoreRoutes = new Hono<AppEnv>()
  .use('*', requireMfa)
  .get('/dashboard', async (c) => {
    const db = c.env.DB;
    const today = new Date().toISOString().slice(0, 10);
    const weekAgo = daysAgo(7);
    const [users, ai, aiWeek, jobs, errors, catalog, deletion, feedback, aiDays] =
      await Promise.all([
        db
          .prepare(
            `SELECT count(*) AS total,
             sum(CASE WHEN is_guest = 1 THEN 1 ELSE 0 END) AS guests,
             sum(CASE WHEN status = 'blocked' THEN 1 ELSE 0 END) AS blocked,
             sum(CASE WHEN last_seen_at >= ? THEN 1 ELSE 0 END) AS active_1d,
             sum(CASE WHEN last_seen_at >= ? THEN 1 ELSE 0 END) AS active_7d,
             sum(CASE WHEN last_seen_at >= ? THEN 1 ELSE 0 END) AS active_30d,
             sum(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS new_7d,
             sum(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS new_30d
           FROM users WHERE deleted_at IS NULL`,
          )
          .bind(daysAgo(1), weekAgo, daysAgo(30), weekAgo, daysAgo(30))
          .first<Record<string, number | null>>(),
        db
          .prepare(
            `SELECT count(*) AS requests, coalesce(sum(input_tokens), 0) AS input_tokens,
             coalesce(sum(output_tokens), 0) AS output_tokens,
             coalesce(sum(coalesce(actual_cost_micros, reserved_cost_micros)), 0) AS cost_micros
           FROM ai_usage WHERE usage_date = ? AND status <> 'released'`,
          )
          .bind(today)
          .first<Record<string, number>>(),
        db
          .prepare(
            `SELECT count(*) AS requests, coalesce(sum(coalesce(actual_cost_micros, reserved_cost_micros)), 0) AS cost_micros
           FROM ai_usage WHERE usage_date >= ? AND status <> 'released'`,
          )
          .bind(weekAgo.slice(0, 10))
          .first<Record<string, number>>(),
        db
          .prepare(
            `SELECT status, count(*) AS n FROM ai_jobs WHERE created_at >= ? GROUP BY status`,
          )
          .bind(weekAgo)
          .all<{ status: string; n: number }>(),
        db
          .prepare(
            `SELECT count(*) AS n24, (SELECT count(*) FROM error_logs WHERE created_at >= ?) AS n7
           FROM error_logs WHERE created_at >= ?`,
          )
          .bind(weekAgo, daysAgo(1))
          .first<{ n24: number; n7: number }>(),
        db
          .prepare(
            `SELECT (SELECT count(*) FROM exercises WHERE status = 'published') AS exercises,
             (SELECT count(*) FROM exercises WHERE status = 'draft') AS exercise_drafts,
             (SELECT count(*) FROM products WHERE source = 'catalog' AND deleted_at IS NULL) AS products,
             (SELECT count(*) FROM products WHERE moderation_status = 'pending' AND deleted_at IS NULL) AS products_pending,
             (SELECT count(*) FROM recipes WHERE user_id IS NULL AND status = 'published' AND deleted_at IS NULL) AS recipes`,
          )
          .first<Record<string, number>>(),
        db
          .prepare(`SELECT count(*) AS n FROM account_deletion_requests WHERE status = 'pending'`)
          .first<{ n: number }>(),
        db
          .prepare(`SELECT count(*) AS n FROM support_feedback WHERE status <> 'closed'`)
          .first<{ n: number }>(),
        db
          .prepare(
            `SELECT usage_date AS date, count(*) AS requests,
             coalesce(sum(coalesce(actual_cost_micros, reserved_cost_micros)), 0) AS cost_micros
           FROM ai_usage WHERE usage_date >= ? AND status <> 'released' GROUP BY usage_date ORDER BY usage_date`,
          )
          .bind(daysAgo(14).slice(0, 10))
          .all<{ date: string; requests: number; cost_micros: number }>(),
      ]);
    return c.json({
      users: {
        total: users?.total ?? 0,
        guests: users?.guests ?? 0,
        blocked: users?.blocked ?? 0,
        active1d: users?.active_1d ?? 0,
        active7d: users?.active_7d ?? 0,
        active30d: users?.active_30d ?? 0,
        new7d: users?.new_7d ?? 0,
        new30d: users?.new_30d ?? 0,
      },
      ai: {
        today: {
          requests: ai?.requests ?? 0,
          inputTokens: ai?.input_tokens ?? 0,
          outputTokens: ai?.output_tokens ?? 0,
          costUsd: (ai?.cost_micros ?? 0) / 1e6,
        },
        week: { requests: aiWeek?.requests ?? 0, costUsd: (aiWeek?.cost_micros ?? 0) / 1e6 },
        byDay: aiDays.results.map((d) => ({
          date: d.date,
          requests: d.requests,
          costUsd: d.cost_micros / 1e6,
        })),
      },
      jobs: Object.fromEntries(jobs.results.map((j) => [j.status, j.n])),
      errors: { last24h: errors?.n24 ?? 0, last7d: errors?.n7 ?? 0 },
      catalog,
      pending: { deletionRequests: deletion?.n ?? 0, feedback: feedback?.n ?? 0 },
    });
  })
  /** Состояние инфраструктуры: задержка D1 и KV, настройка ИИ, последний запуск cron. */
  .get('/health', async (c) => {
    const t0 = Date.now();
    const d1 = await c.env.DB.prepare('SELECT 1 AS ok')
      .first<{ ok: number }>()
      .then(
        (r) => ({ ok: r?.ok === 1, ms: Date.now() - t0 }),
        (e: unknown) => ({ ok: false, ms: Date.now() - t0, error: String(e).slice(0, 200) }),
      );
    const t1 = Date.now();
    const kv = await c.env.CACHE.get('health:probe').then(
      () => ({ ok: true, ms: Date.now() - t1 }),
      (e: unknown) => ({ ok: false, ms: Date.now() - t1, error: String(e).slice(0, 200) }),
    );
    const [cron, size, killSwitch] = await Promise.all([
      c.env.DB.prepare(`SELECT value_json FROM app_configurations WHERE key = 'system.last_cron'`)
        .first<{ value_json: string }>()
        .then((r) => (r ? (JSON.parse(r.value_json) as unknown) : null)),
      c.env.DB.prepare(
        `SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM food_entries) AS food_entries,
           (SELECT count(*) FROM workout_sets) AS workout_sets, (SELECT count(*) FROM ai_messages) AS ai_messages,
           (SELECT count(*) FROM sync_changes) AS sync_changes`,
      ).first<Record<string, number>>(),
      c.env.DB.prepare(`SELECT value_json FROM app_configurations WHERE key = 'ai.kill_switch'`)
        .first<{ value_json: string }>()
        .then((r) => r?.value_json === 'true'),
    ]);
    return c.json({
      env: c.env.APP_ENV,
      d1,
      kv,
      ai: { configured: !!c.env.GEMINI_API_KEY, killSwitch, gateway: !!c.env.GEMINI_BASE_URL },
      lastCron: cron,
      rows: size,
      time: new Date().toISOString(),
    });
  })
  .get('/errors', async (c) => {
    const { limit } = parseQuery(
      c,
      z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }),
    );
    const { results } = await c.env.DB.prepare(
      'SELECT * FROM error_logs ORDER BY created_at DESC LIMIT ?',
    )
      .bind(limit)
      .all();
    return c.json({ items: results });
  })
  .get('/audit', requireMinRole('admin'), async (c) => {
    const q = parseQuery(
      c,
      z.object({
        limit: z.coerce.number().int().min(1).max(200).default(100),
        actorId: z.string().max(64).optional(),
        before: z.string().max(40).optional(),
      }),
    );
    const { results } = await c.env.DB.prepare(
      `SELECT a.id, a.actor_id, u.email AS actor_email, a.action, a.target_type, a.target_id,
         a.details_json, a.request_id, a.created_at
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
       WHERE (? IS NULL OR a.actor_id = ?) AND (? IS NULL OR a.created_at < ?)
       ORDER BY a.created_at DESC LIMIT ?`,
    )
      .bind(q.actorId ?? null, q.actorId ?? null, q.before ?? null, q.before ?? null, q.limit)
      .all();
    return c.json({ items: results });
  })
  // ── Флаги функций и конфигурация ─────────────────────────────────────────
  .get('/flags', async (c) => {
    const { results } = await c.env.DB.prepare('SELECT * FROM feature_flags ORDER BY key').all();
    return c.json({ items: results });
  })
  .put('/flags/:key', requireMinRole('admin'), async (c) => {
    const key = z
      .string()
      .regex(/^[a-z0-9_.-]{2,64}$/)
      .parse(c.req.param('key'));
    const body = await parseJson(
      c,
      z.object({
        enabled: z.boolean(),
        rules: z.record(z.string(), z.unknown()).nullable().optional(),
      }),
    );
    await c.env.DB.prepare(
      `INSERT INTO feature_flags (key, enabled, rules_json, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET enabled = excluded.enabled, rules_json = excluded.rules_json,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
      .bind(
        key,
        body.enabled ? 1 : 0,
        body.rules ? JSON.stringify(body.rules) : null,
        c.get('user').id,
        new Date().toISOString(),
      )
      .run();
    await audit(c, 'flag.update', { type: 'feature_flag', id: key }, { enabled: body.enabled });
    return c.json({ key, enabled: body.enabled });
  })
  .delete('/flags/:key', requireMinRole('admin'), async (c) => {
    await c.env.DB.prepare('DELETE FROM feature_flags WHERE key = ?')
      .bind(c.req.param('key'))
      .run();
    await audit(c, 'flag.delete', { type: 'feature_flag', id: c.req.param('key') });
    return c.body(null, 204);
  })
  // ── Обратная связь ───────────────────────────────────────────────────────
  .get('/feedback', async (c) => {
    const q = parseQuery(
      c,
      z.object({
        status: z.enum(['open', 'in_progress', 'closed']).optional(),
        kind: z.enum(['bug', 'feature', 'content', 'account_deletion', 'other']).optional(),
      }),
    );
    const { results } = await c.env.DB.prepare(
      `SELECT f.*, u.email AS user_email FROM support_feedback f LEFT JOIN users u ON u.id = f.user_id
       WHERE (? IS NULL OR f.status = ?) AND (? IS NULL OR f.kind = ?)
       ORDER BY f.created_at DESC LIMIT 200`,
    )
      .bind(q.status ?? null, q.status ?? null, q.kind ?? null, q.kind ?? null)
      .all();
    return c.json({ items: results });
  })
  .patch('/feedback/:id', async (c) => {
    const { status } = await parseJson(
      c,
      z.object({ status: z.enum(['open', 'in_progress', 'closed']) }),
    );
    const res = await c.env.DB.prepare(
      'UPDATE support_feedback SET status = ?, updated_at = ? WHERE id = ?',
    )
      .bind(status, new Date().toISOString(), c.req.param('id'))
      .run();
    if (!res.meta.changes) throw new ApiError('NOT_FOUND');
    await audit(c, 'feedback.status', { type: 'feedback', id: c.req.param('id') }, { status });
    return c.json({ id: c.req.param('id'), status });
  });
