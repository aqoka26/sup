import { Hono } from 'hono';
import { z } from 'zod';
import { syncPullQuerySchema, syncPushSchema } from '@volt/validation';
import type { SyncChange } from '@volt/types';
import type { AppEnv } from '../env';
import { ApiError } from '../errors';
import { requireAuth } from '../middleware/auth';
import { byUser, rateLimit } from '../middleware/rate-limit';
import { SyncRepository } from '../repositories/sync';
import { ENTITY_DEFS, rowToData } from '../repositories/sync-entities';
import { UsersRepository } from '../repositories/users';
import { privateMediaStorage } from '../services/media-storage';
import { parseJson, parseQuery } from '../validation/validate';

export const meRoutes = new Hono<AppEnv>()
  // Middleware на конкретные префиксы, чтобы неизвестные пути возвращали 404, а не 401.
  .use('/users/*', requireAuth)
  .use('/sync/*', requireAuth)
  .use('/account/*', requireAuth)
  .get('/users/me', async (c) => {
    const authUser = c.get('user');
    const db = c.env.DB;
    const [user, profile, goal] = await Promise.all([
      new UsersRepository(db).findById(authUser.id),
      db
        .prepare('SELECT * FROM profiles WHERE user_id = ?')
        .bind(authUser.id)
        .first<Record<string, unknown> & { id: string; version: number }>(),
      db
        .prepare(
          'SELECT * FROM user_goals WHERE user_id = ? AND is_active = 1 AND deleted_at IS NULL',
        )
        .bind(authUser.id)
        .first<Record<string, unknown> & { id: string; version: number }>(),
    ]);
    if (!user) throw new ApiError('NOT_FOUND');
    return c.json({
      user: {
        id: user.id,
        email: user.email,
        emailVerified: user.email_verified === 1,
        isGuest: user.is_guest === 1,
        roles: authUser.roles,
        createdAt: user.created_at,
      },
      profile: profile
        ? { id: profile.id, version: profile.version, ...rowToData(ENTITY_DEFS.profiles, profile) }
        : null,
      activeGoal: goal
        ? { id: goal.id, version: goal.version, ...rowToData(ENTITY_DEFS.user_goals, goal) }
        : null,
    });
  })
  .post('/sync/push', rateLimit('sync-push', 120, 60, byUser), async (c) => {
    const { changes } = await parseJson(c, syncPushSchema);
    const repo = new SyncRepository(c.env.DB);
    const results = [];
    // Последовательно: порядок изменений важен (сначала тренировка, затем её подходы).
    for (const change of changes)
      results.push(await repo.push(c.get('user').id, change as SyncChange));
    return c.json({ results });
  })
  .get('/sync/pull', rateLimit('sync-pull', 240, 60, byUser), async (c) => {
    const { cursor, limit } = parseQuery(c, syncPullQuerySchema);
    return c.json(await new SyncRepository(c.env.DB).pull(c.get('user').id, cursor, limit));
  })
  .get('/sync/status', async (c) =>
    c.json(await new SyncRepository(c.env.DB).status(c.get('user').id)),
  )
  .post('/account/delete', rateLimit('account-delete', 3, 3600, byUser), async (c) => {
    await parseJson(c, z.object({ confirm: z.literal('DELETE') }));
    const userId = c.get('user').id;
    const users = new UsersRepository(c.env.DB);
    // Сначала удаляем приватные файлы из хранилища (R2 или KV), затем строки в D1 (каскад FK).
    const keys = await users.listPrivateMediaKeys(userId);
    await privateMediaStorage(c.env).delete(keys);
    await users.hardDelete(userId, c.get('requestId'));
    return c.json({ deleted: true, filesDeleted: keys.length });
  });
