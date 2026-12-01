import { USER_ROLES, type UserRole } from '@volt/types';
import { Hono } from 'hono';
import { z } from 'zod';
import { FALLBACK_LIMITS } from '../../ai/budget';
import type { AppEnv } from '../../env';
import { ApiError } from '../../errors';
import { audit, rank, requireMfa, requireMinRole } from '../../middleware/admin';
import { UsersRepository } from '../../repositories/users';
import { privateMediaStorage } from '../../services/media-storage';
import { parseJson, parseQuery } from '../../validation/validate';

interface UserRow {
  id: string;
  email: string | null;
  email_verified: number;
  status: string;
  is_guest: number;
  created_at: string;
  last_seen_at: string | null;
}

const view = (u: UserRow, roles: string[]) => ({
  id: u.id,
  email: u.email,
  emailVerified: u.email_verified === 1,
  status: u.status,
  isGuest: u.is_guest === 1,
  roles,
  createdAt: u.created_at,
  lastSeenAt: u.last_seen_at,
});

const limitsSchema = z
  .object({
    dailyRequests: z.number().int().min(0).max(10_000).nullable(),
    dailyPhotoAnalyses: z.number().int().min(0).max(1000).nullable(),
    dailyVideoAnalyses: z.number().int().min(0).max(100).nullable(),
    dailyBudgetMicros: z.number().int().min(0).max(100_000_000).nullable(),
    monthlyBudgetMicros: z.number().int().min(0).max(1_000_000_000).nullable(),
  })
  .strict();

/**
 * Пользователи. Персонал видит учётные данные, статус, роли, лимиты и количество записей —
 * но не содержимое дневников, фото, переписки с ИИ и данные о здоровье (принцип минимальных прав).
 */
export const adminUserRoutes = new Hono<AppEnv>()
  .use('*', requireMfa, requireMinRole('admin'))
  .get('/', async (c) => {
    const q = parseQuery(
      c,
      z.object({
        q: z.string().trim().max(120).optional(),
        status: z.enum(['active', 'blocked', 'pending_deletion']).optional(),
        role: z.enum(USER_ROLES).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
        offset: z.coerce.number().int().min(0).max(100_000).default(0),
      }),
    );
    const like = q.q ? `%${q.q.toLowerCase().replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
    const { results } = await c.env.DB.prepare(
      `SELECT u.id, u.email, u.email_verified, u.status, u.is_guest, u.created_at, u.last_seen_at,
         (SELECT group_concat(role) FROM user_roles r WHERE r.user_id = u.id) AS roles
       FROM users u
       WHERE u.deleted_at IS NULL
         AND (? IS NULL OR lower(u.email) LIKE ? ESCAPE '\\' OR u.id = ?)
         AND (? IS NULL OR u.status = ?)
         AND (? IS NULL OR EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id AND r.role = ?))
       ORDER BY u.created_at DESC LIMIT ? OFFSET ?`,
    )
      .bind(
        like,
        like,
        q.q ?? null,
        q.status ?? null,
        q.status ?? null,
        q.role ?? null,
        q.role ?? null,
        q.limit + 1,
        q.offset,
      )
      .all<UserRow & { roles: string | null }>();
    return c.json({
      items: results.slice(0, q.limit).map((u) => view(u, u.roles ? u.roles.split(',') : [])),
      hasMore: results.length > q.limit,
    });
  })
  .get('/:id', async (c) => {
    const id = c.req.param('id');
    const db = c.env.DB;
    const u = await db
      .prepare(
        'SELECT id, email, email_verified, status, is_guest, created_at, last_seen_at FROM users WHERE id = ? AND deleted_at IS NULL',
      )
      .bind(id)
      .first<UserRow>();
    if (!u) throw new ApiError('NOT_FOUND');
    const [roles, counts, limits, sessions, usage, mfa] = await Promise.all([
      new UsersRepository(db).getRoles(id),
      db
        .prepare(
          `SELECT (SELECT count(*) FROM workout_sessions WHERE user_id = ?1 AND deleted_at IS NULL) AS workouts,
             (SELECT count(*) FROM food_entries WHERE user_id = ?1 AND deleted_at IS NULL) AS food_entries,
             (SELECT count(*) FROM body_measurements WHERE user_id = ?1 AND deleted_at IS NULL) AS measurements,
             (SELECT count(*) FROM ai_conversations WHERE user_id = ?1) AS ai_conversations,
             (SELECT count(*) FROM media_files WHERE owner_id = ?1 AND status <> 'deleted') AS files`,
        )
        .bind(id)
        .first<Record<string, number>>(),
      db
        .prepare('SELECT * FROM ai_usage_limits WHERE user_id = ?')
        .bind(id)
        .first<Record<string, unknown>>(),
      db
        .prepare(
          `SELECT id, platform, device_name, created_at, last_used_at FROM sessions
           WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_used_at DESC LIMIT 20`,
        )
        .bind(id, new Date().toISOString())
        .all(),
      db
        .prepare(
          `SELECT feature, count(*) AS n FROM ai_usage WHERE user_id = ? AND usage_date >= ? AND status <> 'released' GROUP BY feature`,
        )
        .bind(id, new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10))
        .all<{ feature: string; n: number }>(),
      db
        .prepare('SELECT enabled FROM user_mfa WHERE user_id = ?')
        .bind(id)
        .first<{ enabled: number }>(),
    ]);
    return c.json({
      ...view(u, roles),
      counts,
      mfaEnabled: mfa?.enabled === 1,
      aiLimits: limits
        ? {
            dailyRequests: limits.daily_requests,
            dailyPhotoAnalyses: limits.daily_photo_analyses,
            dailyVideoAnalyses: limits.daily_video_analyses,
            dailyBudgetMicros: limits.daily_budget_micros,
            monthlyBudgetMicros: limits.monthly_budget_micros,
          }
        : null,
      defaultLimits: FALLBACK_LIMITS,
      aiUsage30d: Object.fromEntries(usage.results.map((r) => [r.feature, r.n])),
      sessions: sessions.results,
    });
  })
  /** Блокировка: все сессии отзываются, вход невозможен до разблокировки. */
  .patch('/:id/status', async (c) => {
    const id = c.req.param('id');
    const { status, reason } = await parseJson(
      c,
      z.object({
        status: z.enum(['active', 'blocked']),
        reason: z.string().trim().max(300).optional(),
      }),
    );
    if (id === c.get('user').id)
      throw new ApiError('VALIDATION_ERROR', 'Нельзя заблокировать себя');
    const target = await new UsersRepository(c.env.DB).getRoles(id);
    if (rank(target) >= rank(c.get('user').roles))
      throw new ApiError('FORBIDDEN', 'Нельзя менять статус равного или старшего по роли');
    const now = new Date().toISOString();
    const res = await c.env.DB.prepare(
      'UPDATE users SET status = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
    )
      .bind(status, now, id)
      .run();
    if (!res.meta.changes) throw new ApiError('NOT_FOUND');
    if (status === 'blocked')
      await c.env.DB.prepare(
        'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
      )
        .bind(now, id)
        .run();
    await audit(
      c,
      `user.${status === 'blocked' ? 'block' : 'unblock'}`,
      { type: 'user', id },
      {
        reason: reason ?? null,
      },
    );
    return c.json({ id, status });
  })
  /** Роли персонала назначает только владелец; роль owner через API не выдаётся. */
  .put('/:id/roles', requireMinRole('owner'), async (c) => {
    const id = c.req.param('id');
    const { roles } = await parseJson(
      c,
      z.object({ roles: z.array(z.enum(['user', 'moderator', 'admin'])).max(3) }),
    );
    if (id === c.get('user').id) throw new ApiError('VALIDATION_ERROR', 'Свои роли менять нельзя');
    const users = new UsersRepository(c.env.DB);
    const current = await users.getRoles(id);
    if (current.includes('owner')) throw new ApiError('FORBIDDEN', 'Роль владельца не меняется');
    if (current.includes('guest'))
      throw new ApiError('VALIDATION_ERROR', 'Гостю роли не назначаются');
    const next = [...new Set<UserRole>(['user', ...roles])];
    const now = new Date().toISOString();
    await c.env.DB.batch([
      c.env.DB.prepare(
        `DELETE FROM user_roles WHERE user_id = ? AND role IN ('user', 'moderator', 'admin')`,
      ).bind(id),
      ...next.map((r) =>
        c.env.DB.prepare(
          'INSERT INTO user_roles (user_id, role, granted_by, created_at) VALUES (?, ?, ?, ?)',
        ).bind(id, r, c.get('user').id, now),
      ),
    ]);
    await audit(c, 'user.roles', { type: 'user', id }, { from: current, to: next });
    return c.json({ id, roles: next });
  })
  /** Индивидуальные лимиты ИИ; null — снять и вернуть общие. */
  .put('/:id/limits', async (c) => {
    const id = c.req.param('id');
    const body = await parseJson(c, z.object({ limits: limitsSchema.nullable() }));
    if (!(await c.env.DB.prepare('SELECT 1 AS x FROM users WHERE id = ?').bind(id).first()))
      throw new ApiError('NOT_FOUND');
    if (!body.limits) {
      await c.env.DB.prepare('DELETE FROM ai_usage_limits WHERE user_id = ?').bind(id).run();
    } else {
      const l = body.limits;
      await c.env.DB.prepare(
        `INSERT INTO ai_usage_limits (user_id, daily_requests, daily_photo_analyses, daily_video_analyses,
           daily_budget_micros, monthly_budget_micros, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET daily_requests = excluded.daily_requests,
           daily_photo_analyses = excluded.daily_photo_analyses, daily_video_analyses = excluded.daily_video_analyses,
           daily_budget_micros = excluded.daily_budget_micros, monthly_budget_micros = excluded.monthly_budget_micros,
           updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      )
        .bind(
          id,
          l.dailyRequests,
          l.dailyPhotoAnalyses,
          l.dailyVideoAnalyses,
          l.dailyBudgetMicros,
          l.monthlyBudgetMicros,
          c.get('user').id,
          new Date().toISOString(),
        )
        .run();
    }
    await audit(c, 'user.limits', { type: 'user', id }, { limits: body.limits });
    return c.json({ id, limits: body.limits });
  })
  /** Отзыв всех сессий (например, при подозрении на взлом). */
  .post('/:id/sessions/revoke', async (c) => {
    const id = c.req.param('id');
    const res = await c.env.DB.prepare(
      'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
    )
      .bind(new Date().toISOString(), id)
      .run();
    await audit(c, 'user.sessions_revoke', { type: 'user', id }, { revoked: res.meta.changes });
    return c.json({ revoked: res.meta.changes });
  })
  /**
   * Удаление аккаунта по запросу (например, с сайта). Требует ввести email аккаунта
   * для подтверждения. Удаляются файлы и все строки пользователя (каскад).
   */
  .post('/:id/delete', async (c) => {
    const id = c.req.param('id');
    const { confirmEmail } = await parseJson(
      c,
      z.object({ confirmEmail: z.string().trim().max(254) }),
    );
    const u = await c.env.DB.prepare('SELECT email FROM users WHERE id = ? AND deleted_at IS NULL')
      .bind(id)
      .first<{ email: string | null }>();
    if (!u) throw new ApiError('NOT_FOUND');
    if (!u.email || u.email.toLowerCase() !== confirmEmail.toLowerCase())
      throw new ApiError('VALIDATION_ERROR', 'Email для подтверждения не совпадает');
    const users = new UsersRepository(c.env.DB);
    const roles = await users.getRoles(id);
    if (rank(roles) > 0) throw new ApiError('FORBIDDEN', 'Сначала сними роли персонала');
    const keys = await users.listPrivateMediaKeys(id);
    await privateMediaStorage(c.env).delete(keys);
    await audit(c, 'user.delete', { type: 'user', id }, { files: keys.length });
    await users.hardDelete(id, c.get('requestId'));
    return c.json({ deleted: true, filesDeleted: keys.length });
  });
