import type { Context } from 'hono';
import type { z } from 'zod';
import type { AppEnv } from '../env';
import { ApiError } from '../errors';

/** Максимальный размер JSON-тела запроса (медиа загружаются отдельно). */
export const MAX_JSON_BYTES = 512 * 1024;

function issues(err: z.ZodError) {
  return err.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), message: i.message }));
}

export async function parseJson<S extends z.ZodType>(
  c: Context<AppEnv>,
  schema: S,
): Promise<z.output<S>> {
  const len = Number(c.req.header('Content-Length') ?? '0');
  if (len > MAX_JSON_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE');
  const text = await c.req.text();
  if (text.length > MAX_JSON_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE');
  let body: unknown;
  try {
    body = text.length ? JSON.parse(text) : {};
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'Тело запроса должно быть JSON');
  }
  const r = schema.safeParse(body);
  if (!r.success) throw new ApiError('VALIDATION_ERROR', undefined, issues(r.error));
  return r.data;
}

export function parseQuery<S extends z.ZodType>(c: Context<AppEnv>, schema: S): z.output<S> {
  const r = schema.safeParse(c.req.query());
  if (!r.success) throw new ApiError('VALIDATION_ERROR', undefined, issues(r.error));
  return r.data;
}
