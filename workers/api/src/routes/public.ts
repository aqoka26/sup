import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { ApiError } from '../errors';
import { authenticate } from '../middleware/auth';
import { rateLimit } from '../middleware/rate-limit';
import { parseJson } from '../validation/validate';

const supportSchema = z
  .object({
    kind: z.enum(['bug', 'feature', 'content', 'account_deletion', 'other']),
    message: z.string().trim().min(1).max(5000),
    contactEmail: z.string().trim().toLowerCase().email().max(254).nullable().optional(),
    /** Ловушка для ботов: поле скрыто на сайте, люди его не заполняют. */
    website: z.string().max(200).optional(),
  })
  .strict();

/**
 * Публичные маршруты сайта и приложения без обязательного входа: обращения в поддержку
 * и запросы на удаление аккаунта для тех, кто не может войти (например, потерян пароль).
 */
export const publicRoutes = new Hono<AppEnv>().post(
  '/support',
  rateLimit('public-support', 5, 3600),
  async (c) => {
    const body = await parseJson(c, supportSchema);
    // Если пришёл действующий токен — привязываем обращение к пользователю; без токена — анонимно.
    const header = c.req.header('Authorization');
    const user = header ? await authenticate(c.env, header).catch(() => null) : null;
    if (!user && !body.contactEmail)
      throw new ApiError('VALIDATION_ERROR', 'Укажи email, чтобы мы могли ответить');
    if (body.website) return c.json({ received: true }, 202);
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO support_feedback (id, user_id, kind, message, contact_email, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
    )
      .bind(id, user?.id ?? null, body.kind, body.message, body.contactEmail ?? null, now, now)
      .run();
    return c.json({ id, received: true }, 201);
  },
);
