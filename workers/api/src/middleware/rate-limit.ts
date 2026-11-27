import { createMiddleware } from 'hono/factory';
import type { Context } from 'hono';
import type { AppEnv } from '../env';
import { ApiError } from '../errors';
import { sha256Hex } from '../security/crypto';

/**
 * Лимит запросов с фиксированным окном на D1 (строго согласованно, в отличие от KV).
 * Счётчик увеличивается атомарно через UPSERT ... RETURNING.
 */
export async function consumeRateLimit(
  db: D1Database,
  bucket: string,
  limit: number,
  windowSec: number,
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const windowStart = nowSec - (nowSec % windowSec);
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT (bucket, window_start) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(bucket, windowStart)
    .first<{ count: number }>();
  const count = row?.count ?? 1;
  return { allowed: count <= limit, retryAfterSec: windowStart + windowSec - nowSec };
}

type KeyFn = (c: Context<AppEnv>) => string | Promise<string>;

/** Ключ по IP клиента (заголовок Cloudflare); IP хэшируется перед сохранением. */
export const byIp: KeyFn = async (c) =>
  `ip:${await sha256Hex(c.req.header('CF-Connecting-IP') ?? 'unknown')}`;
export const byUser: KeyFn = (c) => `user:${c.get('user').id}`;

export const rateLimit = (name: string, limit: number, windowSec: number, key: KeyFn = byIp) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const bucket = `${name}:${await key(c)}`;
    const { allowed, retryAfterSec } = await consumeRateLimit(c.env.DB, bucket, limit, windowSec);
    if (!allowed) {
      c.header('Retry-After', String(retryAfterSec));
      throw new ApiError('RATE_LIMITED');
    }
    await next();
  });
