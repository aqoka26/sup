import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { KvMediaStorage, privateMediaStorage } from '../src/services/media-storage';
import { call, guest } from './helpers';

describe('media storage without R2', () => {
  it('falls back to KV when R2 is not bound', () => {
    expect(privateMediaStorage(env).kind).toBe('kv');
  });

  it('stores, reads and deletes a file in KV with its content type', async () => {
    const storage = new KvMediaStorage(env.MEDIA_KV);
    const bytes = new TextEncoder().encode('fake-jpeg-bytes');
    await storage.put('private/u1/photo.jpg', bytes.buffer as ArrayBuffer, 'image/jpeg');
    const obj = await storage.get('private/u1/photo.jpg');
    expect(obj).not.toBeNull();
    expect(obj!.contentType).toBe('image/jpeg');
    expect(obj!.size).toBe(bytes.byteLength);
    expect(await new Response(obj!.body).text()).toBe('fake-jpeg-bytes');
    await storage.delete(['private/u1/photo.jpg']);
    expect(await storage.get('private/u1/photo.jpg')).toBeNull();
  });

  it('rejects files above the KV size limit', async () => {
    const storage = new KvMediaStorage(env.MEDIA_KV);
    await expect(
      storage.put('big', new ArrayBuffer(storage.maxObjectBytes + 1), 'video/mp4'),
    ).rejects.toThrow(RangeError);
  });

  it('deletes the user private files on account deletion', async () => {
    const g = await guest();
    const key = `private/${g.user.id}/body-front.jpg`;
    await new KvMediaStorage(env.MEDIA_KV).put(
      key,
      new Uint8Array([1, 2, 3]).buffer as ArrayBuffer,
      'image/jpeg',
    );
    await env.DB.prepare(
      `INSERT INTO media_files (id, owner_id, visibility, bucket_key, purpose, mime_type, size_bytes, status, created_at)
       VALUES (?, ?, 'private', ?, 'body_photo', 'image/jpeg', 3, 'ready', ?)`,
    )
      .bind(crypto.randomUUID(), g.user.id, key, new Date().toISOString())
      .run();

    const r = await call('/account/delete', { token: g.accessToken, body: { confirm: 'DELETE' } });
    expect(r.json).toEqual({ deleted: true, filesDeleted: 1 });
    expect(await env.MEDIA_KV.get(key)).toBeNull();
  });
});
