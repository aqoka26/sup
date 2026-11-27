import { createMiddleware } from 'hono/factory';
import type { UserRole } from '@volt/types';
import type { AppEnv, AuthUser } from '../env';
import { ApiError } from '../errors';
import { verifyAccessToken } from '../auth/tokens';
import { SessionsRepository } from '../repositories/sessions';
import { UsersRepository } from '../repositories/users';

function bearer(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+([A-Za-z0-9\-_.]+)$/.exec(header);
  return m ? m[1]! : null;
}

/**
 * Проверяет access-токен, активность сессии и статус пользователя.
 * Роли берутся из базы, а не из токена, чтобы отзыв прав действовал сразу.
 */
export async function authenticate(
  env: AppEnv['Bindings'],
  header: string | undefined,
): Promise<AuthUser> {
  const token = bearer(header);
  if (!token) throw new ApiError('UNAUTHORIZED');
  const claims = await verifyAccessToken(env, token);
  const sessions = new SessionsRepository(env.DB);
  if (!(await sessions.isActive(claims.sid, claims.sub)))
    throw new ApiError('UNAUTHORIZED', 'Сессия завершена');
  const users = new UsersRepository(env.DB);
  const user = await users.findById(claims.sub);
  if (!user) throw new ApiError('UNAUTHORIZED');
  if (user.status === 'blocked') throw new ApiError('ACCOUNT_BLOCKED');
  const roles = await users.getRoles(user.id);
  return { id: user.id, roles, isGuest: user.is_guest === 1, sessionId: claims.sid };
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  c.set('user', await authenticate(c.env, c.req.header('Authorization')));
  await next();
});

/** Допускает только перечисленные роли (owner всегда допускается). */
export const requireRole = (...allowed: UserRole[]) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    if (!user.roles.some((r) => r === 'owner' || allowed.includes(r)))
      throw new ApiError('FORBIDDEN');
    await next();
  });

/** Требует зарегистрированный (не гостевой) аккаунт — например, для облачных ИИ-функций. */
export const requireRegistered = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('user').isGuest)
    throw new ApiError('FORBIDDEN', 'Эта функция доступна после регистрации');
  await next();
});
