import { toLocalDate } from '@volt/calculations';
import type { ApiClient } from '../api/client';
import type { SqlExecutor } from '../db/types';
import { getSetting, setSetting } from '../training/workout';

/**
 * Фото прогресса. По умолчанию хранятся только на устройстве, в приватной папке приложения.
 * Облачная копия создаётся лишь после явного включения пользователем (PHOTO_CLOUD_KEY).
 * Приложение не оценивает по фото процент жира или состояние здоровья.
 */
export type PhotoPose = 'front' | 'side' | 'back';
export const PHOTO_POSES: readonly PhotoPose[] = ['front', 'side', 'back'];
export type PhotoCloudStatus = 'local' | 'pending' | 'synced' | 'remote';

export interface BodyPhoto {
  id: string;
  pose: PhotoPose;
  localDate: string;
  takenAt: string;
  weightKg: number | null;
  fileUri: string | null;
  sizeBytes: number | null;
  cloudStatus: PhotoCloudStatus;
}

/** Работа с файлами вынесена в интерфейс: в приложении — expo-file-system, в тестах — node:fs. */
export interface PhotoFileStore {
  /** Скопировать файл (из камеры или галереи) в приватную папку. */
  importFile(sourceUri: string, id: string): Promise<{ uri: string; size: number }>;
  write(id: string, bytes: Uint8Array): Promise<{ uri: string; size: number }>;
  read(uri: string): Promise<Uint8Array<ArrayBuffer>>;
  remove(uri: string): Promise<void>;
}

export const PHOTO_CLOUD_KEY = 'photos_cloud_sync';
export const PHOTO_LOCK_KEY = 'photos_biometric_lock';

interface PhotoRow {
  id: string;
  pose: PhotoPose;
  local_date: string;
  taken_at: string;
  weight_kg: number | null;
  file_uri: string | null;
  size_bytes: number | null;
  cloud_status: PhotoCloudStatus;
}

const toPhoto = (r: PhotoRow): BodyPhoto => ({
  id: r.id,
  pose: r.pose,
  localDate: r.local_date,
  takenAt: r.taken_at,
  weightKg: r.weight_kg,
  fileUri: r.file_uri,
  sizeBytes: r.size_bytes,
  cloudStatus: r.cloud_status,
});

export async function listPhotos(db: SqlExecutor, pose?: PhotoPose): Promise<BodyPhoto[]> {
  const rows = await db.all<PhotoRow>(
    `SELECT * FROM body_photos WHERE (? IS NULL OR pose = ?) ORDER BY local_date DESC, taken_at DESC`,
    [pose ?? null, pose ?? null],
  );
  return rows.map(toPhoto);
}

export async function getPhoto(db: SqlExecutor, id: string): Promise<BodyPhoto | null> {
  const r = await db.first<PhotoRow>('SELECT * FROM body_photos WHERE id = ?', [id]);
  return r ? toPhoto(r) : null;
}

export interface AddPhotoInput {
  sourceUri: string;
  pose: PhotoPose;
  takenAt: Date;
  timeZone: string;
  /** Вес на дату фото (последний замер), если известен. */
  weightKg: number | null;
}

export async function addPhoto(
  db: SqlExecutor,
  files: PhotoFileStore,
  newId: () => string,
  input: AddPhotoInput,
): Promise<BodyPhoto> {
  const id = newId();
  const { uri, size } = await files.importFile(input.sourceUri, id);
  const cloud = (await getSetting(db, PHOTO_CLOUD_KEY)) === '1';
  const photo: BodyPhoto = {
    id,
    pose: input.pose,
    localDate: toLocalDate(input.takenAt, input.timeZone),
    takenAt: input.takenAt.toISOString(),
    weightKg: input.weightKg,
    fileUri: uri,
    sizeBytes: size,
    cloudStatus: cloud ? 'pending' : 'local',
  };
  await db.run(
    `INSERT INTO body_photos (id, pose, local_date, taken_at, weight_kg, file_uri, size_bytes, cloud_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      photo.pose,
      photo.localDate,
      photo.takenAt,
      photo.weightKg,
      uri,
      size,
      photo.cloudStatus,
      new Date().toISOString(),
    ],
  );
  return photo;
}

/** Удаляет фото с устройства и (если была облачная копия) из облака. */
export async function deletePhoto(
  db: SqlExecutor,
  files: PhotoFileStore,
  api: ApiClient | null,
  id: string,
): Promise<void> {
  const p = await getPhoto(db, id);
  if (!p) return;
  if ((p.cloudStatus === 'synced' || p.cloudStatus === 'remote') && api) {
    await api.request('DELETE', `/media/body-photos/${id}`);
  }
  if (p.fileUri) await files.remove(p.fileUri);
  await db.run('DELETE FROM body_photos WHERE id = ?', [id]);
}

/**
 * Полное удаление всех фото: файлы на устройстве, записи и облачная копия (если включалась).
 * Облако очищается первым: при ошибке сети локальные данные не трогаются.
 */
export async function deleteAllPhotos(
  db: SqlExecutor,
  files: PhotoFileStore,
  api: ApiClient | null,
): Promise<number> {
  const all = await listPhotos(db);
  if (api && all.some((p) => p.cloudStatus === 'synced' || p.cloudStatus === 'remote')) {
    await api.request('DELETE', '/media/body-photos');
  }
  for (const p of all) if (p.fileUri) await files.remove(p.fileUri);
  await db.run('DELETE FROM body_photos');
  await setSetting(db, PHOTO_CLOUD_KEY, null);
  return all.length;
}

export async function isPhotoCloudEnabled(db: SqlExecutor): Promise<boolean> {
  return (await getSetting(db, PHOTO_CLOUD_KEY)) === '1';
}

/** Включение облачной копии ставит все локальные фото в очередь на загрузку. */
export async function enablePhotoCloud(db: SqlExecutor): Promise<void> {
  await setSetting(db, PHOTO_CLOUD_KEY, '1');
  await db.run("UPDATE body_photos SET cloud_status = 'pending' WHERE cloud_status = 'local'");
}

/** Отключение: облачные копии удаляются, фото остаются на устройстве. */
export async function disablePhotoCloud(db: SqlExecutor, api: ApiClient): Promise<void> {
  await api.request('DELETE', '/media/body-photos');
  await db.run("DELETE FROM body_photos WHERE cloud_status = 'remote' AND file_uri IS NULL");
  await db.run("UPDATE body_photos SET cloud_status = 'local'");
  await setSetting(db, PHOTO_CLOUD_KEY, null);
}

interface RemotePhoto {
  id: string;
  pose: PhotoPose;
  localDate: string;
  takenAt: string | null;
  weightKg: number | null;
  sizeBytes: number | null;
}

export interface PhotoSyncResult {
  uploaded: number;
  discovered: number;
  failed: number;
}

/**
 * Синхронизация фото (только при включённой облачной копии): загрузка ожидающих
 * и регистрация фото с других устройств (файл скачивается при открытии — downloadPhoto).
 */
export async function syncPhotos(
  db: SqlExecutor,
  files: PhotoFileStore,
  api: ApiClient,
): Promise<PhotoSyncResult> {
  const result: PhotoSyncResult = { uploaded: 0, discovered: 0, failed: 0 };
  if (!(await isPhotoCloudEnabled(db))) return result;
  const pending = await db.all<PhotoRow>(
    "SELECT * FROM body_photos WHERE cloud_status = 'pending'",
  );
  for (const row of pending) {
    if (!row.file_uri) continue;
    try {
      const bytes = await files.read(row.file_uri);
      await api.request('PUT', `/media/body-photos/${row.id}`, {
        rawBody: { bytes, contentType: 'image/jpeg' },
        query: {
          pose: row.pose,
          localDate: row.local_date,
          takenAt: row.taken_at,
          ...(row.weight_kg !== null ? { weightKg: row.weight_kg } : {}),
        },
      });
      await db.run("UPDATE body_photos SET cloud_status = 'synced' WHERE id = ?", [row.id]);
      result.uploaded += 1;
    } catch {
      result.failed += 1;
    }
  }
  const { photos } = await api.get<{ photos: RemotePhoto[] }>('/media/body-photos');
  for (const p of photos) {
    const exists = await db.first<{ id: string }>('SELECT id FROM body_photos WHERE id = ?', [
      p.id,
    ]);
    if (exists) continue;
    await db.run(
      `INSERT INTO body_photos (id, pose, local_date, taken_at, weight_kg, file_uri, size_bytes, cloud_status, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, 'remote', ?)`,
      [
        p.id,
        p.pose,
        p.localDate,
        p.takenAt ?? `${p.localDate}T12:00:00.000Z`,
        p.weightKg,
        p.sizeBytes,
        new Date().toISOString(),
      ],
    );
    result.discovered += 1;
  }
  return result;
}

/** Скачать файл фото, сохранённого с другого устройства. */
export async function downloadPhoto(
  db: SqlExecutor,
  files: PhotoFileStore,
  api: ApiClient,
  id: string,
): Promise<BodyPhoto | null> {
  const p = await getPhoto(db, id);
  if (!p || p.fileUri) return p;
  const bytes = await api.getBytes(`/media/body-photos/${id}/file`);
  const { uri, size } = await files.write(id, bytes);
  await db.run(
    "UPDATE body_photos SET file_uri = ?, size_bytes = ?, cloud_status = 'synced' WHERE id = ?",
    [uri, size, id],
  );
  return getPhoto(db, id);
}

/** Пары «до/после» для сравнения: самое раннее и самое позднее фото выбранного ракурса. */
export function beforeAfter(
  photos: readonly BodyPhoto[],
  pose: PhotoPose,
): [BodyPhoto, BodyPhoto] | null {
  const own = photos
    .filter((p) => p.pose === pose)
    .sort((a, b) => a.takenAt.localeCompare(b.takenAt));
  if (own.length < 2) return null;
  return [own[0]!, own[own.length - 1]!];
}
