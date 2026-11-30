import { isValidTimeZone, REMINDER_CATEGORIES } from '@volt/calculations';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { requireAuth } from '../middleware/auth';
import { byUser, rateLimit } from '../middleware/rate-limit';
import { EXPO_TOKEN_RE } from '../services/push';
import { parseJson } from '../validation/validate';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const registerSchema = z.object({
  token: z.string().regex(EXPO_TOKEN_RE),
  platform: z.enum(['android', 'ios']),
  timezone: z.string().max(64).refine(isValidTimeZone, 'Неизвестный часовой пояс'),
  enabled: z.partialRecord(z.enum(REMINDER_CATEGORIES), z.boolean()),
  quietHours: z.object({ start: hhmm, end: hhmm }).nullable(),
  weeklyReport: z.object({ weekday: z.number().int().min(1).max(7), time: hhmm }),
});

/**
 * Регистрация устройства для push. Сервер отправляет push только для недельного отчёта;
 * остальные напоминания — локальные, планируются на устройстве.
 */
export const notificationRoutes = new Hono<AppEnv>()
  .use('*', requireAuth)
  .put('/push-token', rateLimit('push-token', 30, 3600, byUser), async (c) => {
    const body = await parseJson(c, registerSchema);
    const userId = c.get('user').id;
    const now = new Date().toISOString();
    const stmts = [
      // Токен принадлежит устройству: при входе в другой аккаунт он переходит к новому пользователю.
      c.env.DB.prepare(
        `INSERT INTO push_tokens (id, user_id, token, platform, timezone, created_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform,
           timezone = excluded.timezone, last_seen_at = excluded.last_seen_at, revoked_at = NULL,
           last_weekly_report_at = CASE WHEN push_tokens.user_id = excluded.user_id
             THEN push_tokens.last_weekly_report_at ELSE NULL END`,
      ).bind(crypto.randomUUID(), userId, body.token, body.platform, body.timezone, now, now),
      ...REMINDER_CATEGORIES.map((cat) =>
        c.env.DB.prepare(
          `INSERT INTO notification_preferences (user_id, category, enabled, schedule_json, quiet_start, quiet_end, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (user_id, category) DO UPDATE SET enabled = excluded.enabled,
             schedule_json = excluded.schedule_json, quiet_start = excluded.quiet_start,
             quiet_end = excluded.quiet_end, updated_at = excluded.updated_at`,
        ).bind(
          userId,
          cat,
          body.enabled[cat] === false ? 0 : 1,
          cat === 'weekly_report' ? JSON.stringify(body.weeklyReport) : null,
          body.quietHours?.start ?? null,
          body.quietHours?.end ?? null,
          now,
        ),
      ),
    ];
    await c.env.DB.batch(stmts);
    return c.json({ registered: true, push: ['weekly_report'] });
  })
  .delete('/push-token', async (c) => {
    const { token } = await parseJson(c, z.object({ token: z.string().regex(EXPO_TOKEN_RE) }));
    await c.env.DB.prepare(
      'UPDATE push_tokens SET revoked_at = ? WHERE token = ? AND user_id = ? AND revoked_at IS NULL',
    )
      .bind(new Date().toISOString(), token, c.get('user').id)
      .run();
    return c.body(null, 204);
  });
