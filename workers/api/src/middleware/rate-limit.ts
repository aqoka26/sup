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

/**
 * IP клиента. Запросы через собственный ретранслятор (зеркало API для сетей, где Cloudflare
 * замедляют) приходят с IP ретранслятора; настоящий IP он передаёт в X-Relay-Client-IP вместе
 * с общим секретом RELAY_SECRET. Без верного секрета заголовок игнорируется.
 */
export function clientIp(c: Context<AppEnv>): string {
  const secret = c.env.RELAY_SECRET;
  const relayed = c.req.header('X-Relay-Client-IP');
  if (secret && relayed && c.req.header('X-Relay-Secret') === secret) return relayed.slice(0, 64);
  return c.req.header('CF-Connecting-IP') ?? 'unknown';
}

/** Ключ по IP клиента; IP хэшируется перед сохранением. */
export const byIp: KeyFn = async (c) => `ip:${await sha256Hex(clientIp(c))}`;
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
