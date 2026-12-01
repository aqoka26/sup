import type { UserRole } from '@volt/types';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env';
import { ApiError } from '../errors';

/** Роли персонала: модератор — контент и обратная связь, админ — всё, кроме ролей, владелец — всё. */
export const STAFF_ROLES: UserRole[] = ['moderator', 'admin', 'owner'];
/** Отметка двухфакторной проверки в сессии действует 12 часов. */
export const MFA_TTL_MS = 12 * 3600_000;

export const isStaff = (roles: UserRole[]) => roles.some((r) => STAFF_ROLES.includes(r));
export const rank = (roles: UserRole[]) =>
  roles.includes('owner') ? 3 : roles.includes('admin') ? 2 : roles.includes('moderator') ? 1 : 0;

/** Персонал без гостевых аккаунтов. Двухфакторная проверка здесь ещё не требуется (её настройка). */
export const requireStaff = createMiddleware<AppEnv>(async (c, next) => {
  const u = c.get('user');
  if (u.isGuest || !isStaff(u.roles)) throw new ApiError('FORBIDDEN');
  await next();
});

/** Сессия прошла проверку TOTP не раньше 12 часов назад. */
export const requireMfa = createMiddleware<AppEnv>(async (c, next) => {
  const u = c.get('user');
  const row = await c.env.DB.prepare(
    `SELECT s.mfa_verified_at, m.enabled FROM sessions s
     LEFT JOIN user_mfa m ON m.user_id = s.user_id
     WHERE s.id = ? AND s.user_id = ?`,
  )
    .bind(u.sessionId, u.id)
    .first<{ mfa_verified_at: string | null; enabled: number | null }>();
  const at = row?.mfa_verified_at ? Date.parse(row.mfa_verified_at) : 0;
  if (row?.enabled !== 1 || Date.now() - at > MFA_TTL_MS) throw new ApiError('MFA_REQUIRED');
  await next();
});

/** Минимальная роль для действия: moderator < admin < owner. */
export const requireMinRole = (role: 'moderator' | 'admin' | 'owner') =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (rank(c.get('user').roles) < rank([role])) throw new ApiError('FORBIDDEN');
    await next();
  });

/** Запись в журнал административных действий. Без секретов, тел запросов и данных о здоровье. */
export async function audit(
  c: Context<AppEnv>,
  action: string,
  target: { type: string; id: string | null },
  details?: Record<string, unknown>,
): Promise<void> {
  await c.env.DB.prepare(
    `INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details_json, request_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      crypto.randomUUID(),
      c.get('user').id,
      action,
      target.type,
      target.id,
      details ? JSON.stringify(details) : null,
      c.get('requestId'),
      new Date().toISOString(),
    )
    .run();
}
