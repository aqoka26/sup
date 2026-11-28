import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { ApiError } from '../errors';
import { requireAuth } from '../middleware/auth';
import { byUser, rateLimit } from '../middleware/rate-limit';
import { privateMediaStorage } from '../services/media-storage';
import { parseQuery } from '../validation/validate';

/**
 * Добровольная облачная копия фото прогресса. По умолчанию фото хранятся только на устройстве;
 * клиент вызывает эти методы лишь после явного включения синхронизации фото пользователем.
 * Файлы приватные: доступны только владельцу, удаляются вместе с аккаунтом (media_files).
 */
export const BODY_PHOTO_MAX_BYTES = 6 * 1024 * 1024;
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

const uuid = z.string().uuid();
const photoMeta = z.object({
  pose: z.enum(['front', 'side', 'back']),
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  takenAt: z.string().datetime({ offset: true }),
  weightKg: z.coerce.number().min(20).max(400).optional(),
});

export interface BodyPhotoMeta {
  id: string;
  pose: 'front' | 'side' | 'back';
  localDate: string;
  takenAt: string | null;
  weightKg: number | null;
  sizeBytes: number | null;
  updatedAt: string;
}

interface PhotoRow {
  id: string;
  pose: BodyPhotoMeta['pose'];
  local_date: string;
  taken_at: string | null;
  weight_kg: number | null;
  size_bytes: number | null;
  updated_at: string;
  media_file_id: string | null;
}

const toMeta = (r: PhotoRow): BodyPhotoMeta => ({
  id: r.id,
  pose: r.pose,
  localDate: r.local_date,
  takenAt: r.taken_at,
  weightKg: r.weight_kg,
  sizeBytes: r.size_bytes,
  updatedAt: r.updated_at,
});

const keyFor = (userId: string, photoId: string) => `private/${userId}/body-photos/${photoId}.jpg`;

function photoId(raw: string): string {
  const parsed = uuid.safeParse(raw);
  if (!parsed.success) throw new ApiError('NOT_FOUND');
  return parsed.data;
}

export const mediaRoutes = new Hono<AppEnv>()
  .use('*', requireAuth)
  .get('/body-photos', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT * FROM body_photos WHERE user_id = ? AND deleted_at IS NULL AND media_file_id IS NOT NULL
       ORDER BY local_date DESC, created_at DESC LIMIT 500`,
    )
      .bind(c.get('user').id)
      .all<PhotoRow>();
    return c.json({ photos: results.map(toMeta) });
  })
  .put('/body-photos/:id', rateLimit('body-photo-upload', 60, 3600, byUser), async (c) => {
    const id = photoId(c.req.param('id'));
    const meta = parseQuery(c, photoMeta);
    const userId = c.get('user').id;
    if ((c.req.header('Content-Type') ?? '').split(';')[0]?.trim() !== 'image/jpeg') {
      throw new ApiError('VALIDATION_ERROR', undefined, {
        field: 'Content-Type',
        expected: 'image/jpeg',
      });
    }
    const declared = Number(c.req.header('Content-Length') ?? '0');
    if (declared > BODY_PHOTO_MAX_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE');
    const data = await c.req.arrayBuffer();
    if (data.byteLength === 0) throw new ApiError('VALIDATION_ERROR');
    if (data.byteLength > BODY_PHOTO_MAX_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE');
    const head = new Uint8Array(data, 0, 3);
    if (!JPEG_MAGIC.every((b, i) => head[i] === b)) {
      throw new ApiError('VALIDATION_ERROR', undefined, { field: 'body', expected: 'jpeg' });
    }

    // Чужой id не перезаписывается: запись с этим id должна принадлежать пользователю или отсутствовать.
    const existing = await c.env.DB.prepare('SELECT user_id FROM body_photos WHERE id = ?')
      .bind(id)
      .first<{ user_id: string }>();
    if (existing && existing.user_id !== userId) throw new ApiError('NOT_FOUND');

    const storage = privateMediaStorage(c.env);
    const key = keyFor(userId, id);
    await storage.put(key, data, 'image/jpeg');
    const now = new Date().toISOString();
    const media = await c.env.DB.prepare('SELECT id FROM media_files WHERE bucket_key = ?')
      .bind(key)
      .first<{ id: string }>();
    const mediaId = media?.id ?? crypto.randomUUID();
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO media_files (id, owner_id, visibility, bucket_key, purpose, mime_type, size_bytes, status, created_at)
         VALUES (?, ?, 'private', ?, 'body_photo', 'image/jpeg', ?, 'ready', ?)
         ON CONFLICT (bucket_key) DO UPDATE SET size_bytes = excluded.size_bytes, status = 'ready', deleted_at = NULL`,
      ).bind(mediaId, userId, key, data.byteLength, now),
      c.env.DB.prepare(
        `INSERT INTO body_photos (id, user_id, media_file_id, pose, local_date, weight_kg, taken_at, size_bytes, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT (id) DO UPDATE SET media_file_id = excluded.media_file_id, pose = excluded.pose,
           local_date = excluded.local_date, weight_kg = excluded.weight_kg, taken_at = excluded.taken_at,
           size_bytes = excluded.size_bytes, version = body_photos.version + 1,
           updated_at = excluded.updated_at, deleted_at = NULL`,
      ).bind(
        id,
        userId,
        mediaId,
        meta.pose,
        meta.localDate,
        meta.weightKg ?? null,
        meta.takenAt,
        data.byteLength,
        now,
        now,
      ),
    ]);
    const row = await c.env.DB.prepare('SELECT * FROM body_photos WHERE id = ?')
      .bind(id)
      .first<PhotoRow>();
    return c.json({ photo: toMeta(row!) });
  })
  .get('/body-photos/:id/file', rateLimit('body-photo-download', 300, 3600, byUser), async (c) => {
    const id = photoId(c.req.param('id'));
    const row = await c.env.DB.prepare(
      'SELECT id FROM body_photos WHERE id = ? AND user_id = ? AND deleted_at IS NULL AND media_file_id IS NOT NULL',
    )
      .bind(id, c.get('user').id)
      .first();
    if (!row) throw new ApiError('NOT_FOUND');
    const obj = await privateMediaStorage(c.env).get(keyFor(c.get('user').id, id));
    if (!obj) throw new ApiError('NOT_FOUND');
    return new Response(obj.body, {
      headers: {
        'Content-Type': obj.contentType,
        'Cache-Control': 'private, no-store',
        ...(obj.size ? { 'Content-Length': String(obj.size) } : {}),
      },
    });
  })
  .delete('/body-photos/:id', async (c) => {
    const id = photoId(c.req.param('id'));
    await deletePhotos(c.env, c.get('user').id, [id]);
    return c.body(null, 204);
  })
  /** Полное удаление облачной копии всех фото (например, при отключении синхронизации). */
  .delete('/body-photos', async (c) => {
    const userId = c.get('user').id;
    const { results } = await c.env.DB.prepare(
      'SELECT id FROM body_photos WHERE user_id = ? AND media_file_id IS NOT NULL AND deleted_at IS NULL',
    )
      .bind(userId)
      .all<{ id: string }>();
    await deletePhotos(
      c.env,
      userId,
      results.map((r) => r.id),
    );
    return c.json({ deleted: results.length });
  });

async function deletePhotos(env: AppEnv['Bindings'], userId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await privateMediaStorage(env).delete(ids.map((id) => keyFor(userId, id)));
  const now = new Date().toISOString();
  const stmts = ids.flatMap((id) => [
    env.DB.prepare(
      `UPDATE media_files SET status = 'deleted', deleted_at = ? WHERE owner_id = ? AND bucket_key = ?`,
    ).bind(now, userId, keyFor(userId, id)),
    env.DB.prepare(
      `UPDATE body_photos SET deleted_at = ?, media_file_id = NULL, updated_at = ?, version = version + 1
       WHERE id = ? AND user_id = ?`,
    ).bind(now, now, id, userId),
  ]);
  await env.DB.batch(stmts);
}
