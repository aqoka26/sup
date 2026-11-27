import { Hono } from 'hono';
import {
  emailLoginSchema,
  emailRegisterSchema,
  googleSignInSchema,
  guestSignInSchema,
  refreshSchema,
} from '@volt/validation';
import type { AppEnv } from '../env';
import { ApiError } from '../errors';
import { authenticate, requireAuth } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import { AuthService } from '../services/auth-service';
import { SessionsRepository } from '../repositories/sessions';
import { parseJson } from '../validation/validate';

/**
 * Если запрос пришёл с access-токеном гостя, регистрация превращает этот гостевой
 * аккаунт в постоянный — все его данные сохраняются (перенос гостевых данных).
 */
async function guestUserId(c: {
  env: AppEnv['Bindings'];
  req: { header(name: string): string | undefined };
}): Promise<string | undefined> {
  const header = c.req.header('Authorization');
  if (!header) return undefined;
  const user = await authenticate(c.env, header);
  if (!user.isGuest)
    throw new ApiError('CONFLICT', 'Уже выполнен вход в зарегистрированный аккаунт');
  return user.id;
}

export const authRoutes = new Hono<AppEnv>()
  .use('/*', rateLimit('auth', 30, 60))
  .post('/guest', rateLimit('auth-guest', 5, 3600), async (c) => {
    const body = await parseJson(c, guestSignInSchema);
    return c.json(await new AuthService(c.env).signInGuest(body), 201);
  })
  .post('/google', async (c) => {
    const body = await parseJson(c, googleSignInSchema);
    const result = await new AuthService(c.env).signInWithGoogle(body, await guestUserId(c));
    return c.json(result, result.created ? 201 : 200);
  })
  .post('/email/register', rateLimit('auth-register', 5, 3600), async (c) => {
    const body = await parseJson(c, emailRegisterSchema);
    return c.json(await new AuthService(c.env).registerWithEmail(body, await guestUserId(c)), 201);
  })
  .post('/email/login', rateLimit('auth-login', 10, 900), async (c) => {
    const body = await parseJson(c, emailLoginSchema);
    return c.json(await new AuthService(c.env).loginWithEmail(body));
  })
  .post('/refresh', async (c) => {
    const body = await parseJson(c, refreshSchema);
    return c.json(await new AuthService(c.env).refresh(body.refreshToken, {}));
  })
  .post('/logout', requireAuth, async (c) => {
    const user = c.get('user');
    await new SessionsRepository(c.env.DB).revoke(user.sessionId, user.id);
    return c.body(null, 204);
  })
  .get('/sessions', requireAuth, async (c) => {
    const user = c.get('user');
    const sessions = await new SessionsRepository(c.env.DB).listActive(user.id);
    return c.json({
      sessions: sessions.map((s) => ({
        id: s.id,
        deviceName: s.device_name,
        platform: s.platform,
        createdAt: s.created_at,
        lastUsedAt: s.last_used_at,
        current: s.id === user.sessionId,
      })),
    });
  })
  .delete('/sessions/:id', requireAuth, async (c) => {
    const user = c.get('user');
    // Отзыв только собственной сессии: user_id из проверенного токена.
    const ok = await new SessionsRepository(c.env.DB).revoke(c.req.param('id'), user.id);
    if (!ok) throw new ApiError('NOT_FOUND');
    return c.body(null, 204);
  })
  .post('/sessions/revoke-others', requireAuth, async (c) => {
    const user = c.get('user');
    const revoked = await new SessionsRepository(c.env.DB).revokeAll(user.id, user.sessionId);
    return c.json({ revoked });
  });
