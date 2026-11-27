import type { Env } from '../env';

/**
 * Хранилище файлов. Основной вариант — R2; если R2 не подключён к аккаунту
 * (например, без привязки карты), используется Workers KV, доступный на
 * бесплатном плане без карты.
 *
 * Ограничения KV-режима (бесплатный план Cloudflare, проверь актуальные лимиты):
 *  - до 25 МиБ на файл — достаточно для фото и экспортов, но не для видео;
 *  - ~1 ГБ на аккаунт и ~1000 записей в сутки;
 *  - видео для анализа техники передаются в Gemini напрямую, без хранения.
 */
export interface MediaObject {
  body: ReadableStream;
  contentType: string;
  size: number;
}

export interface MediaStorage {
  readonly kind: 'r2' | 'kv';
  readonly maxObjectBytes: number;
  put(key: string, data: ArrayBuffer, contentType: string, ttlSec?: number): Promise<void>;
  get(key: string): Promise<MediaObject | null>;
  delete(keys: string[]): Promise<void>;
}

export const KV_MAX_OBJECT_BYTES = 25 * 1024 * 1024;
export const R2_MAX_OBJECT_BYTES = 100 * 1024 * 1024;
/** Минимальный TTL, который принимает KV. */
const KV_MIN_TTL_SEC = 60;

export class R2MediaStorage implements MediaStorage {
  readonly kind = 'r2' as const;
  readonly maxObjectBytes = R2_MAX_OBJECT_BYTES;
  constructor(private readonly bucket: R2Bucket) {}

  async put(key: string, data: ArrayBuffer, contentType: string): Promise<void> {
    // Срок жизни временных файлов в R2 обслуживается cron-очисткой по media_files.expires_at.
    await this.bucket.put(key, data, { httpMetadata: { contentType } });
  }

  async get(key: string): Promise<MediaObject | null> {
    const obj = await this.bucket.get(key);
    if (!obj) return null;
    return {
      body: obj.body,
      contentType: obj.httpMetadata?.contentType ?? 'application/octet-stream',
      size: obj.size,
    };
  }

  async delete(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += 1000) await this.bucket.delete(keys.slice(i, i + 1000));
  }
}

interface KvMeta {
  contentType: string;
  size: number;
}

export class KvMediaStorage implements MediaStorage {
  readonly kind = 'kv' as const;
  readonly maxObjectBytes = KV_MAX_OBJECT_BYTES;
  constructor(private readonly kv: KVNamespace) {}

  async put(key: string, data: ArrayBuffer, contentType: string, ttlSec?: number): Promise<void> {
    if (data.byteLength > this.maxObjectBytes)
      throw new RangeError('Object too large for KV storage');
    const metadata: KvMeta = { contentType, size: data.byteLength };
    await this.kv.put(key, data, {
      metadata,
      ...(ttlSec ? { expirationTtl: Math.max(KV_MIN_TTL_SEC, Math.ceil(ttlSec)) } : {}),
    });
  }

  async get(key: string): Promise<MediaObject | null> {
    const { value, metadata } = await this.kv.getWithMetadata<KvMeta>(key, 'stream');
    if (!value) return null;
    return {
      body: value,
      contentType: metadata?.contentType ?? 'application/octet-stream',
      size: metadata?.size ?? 0,
    };
  }

  async delete(keys: string[]): Promise<void> {
    for (const key of keys) await this.kv.delete(key);
  }
}

/** Приватные пользовательские файлы: R2, если подключён, иначе KV. */
export function privateMediaStorage(env: Env): MediaStorage {
  return env.MEDIA_PRIVATE
    ? new R2MediaStorage(env.MEDIA_PRIVATE)
    : new KvMediaStorage(env.MEDIA_KV);
}

/** Публичные файлы каталога (иллюстрации, фото рецептов): R2, если подключён, иначе KV. */
export function publicMediaStorage(env: Env): MediaStorage {
  return env.MEDIA_PUBLIC ? new R2MediaStorage(env.MEDIA_PUBLIC) : new KvMediaStorage(env.MEDIA_KV);
}
