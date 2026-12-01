import type {
  CatalogExercise,
  CatalogProgram,
  EquipmentRef,
  MuscleGroupRef,
  TrainingCatalog,
} from '@volt/types';
import type { ApiClient } from '../api/client';
import type { SqlDatabase, SqlExecutor } from '../db/types';

const VERSION_KEY = 'catalog_version';
const FETCHED_KEY = 'catalog_fetched_at';

/** Нижний регистр + ё→е для поиска по-русски и по-английски. */
export function normalizeSearch(s: string): string {
  return s.toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ').trim();
}

/**
 * Загружает каталог тренировок с сервера (условный запрос по версии) и сохраняет
 * в локальную базу целиком, одной транзакцией — после этого каталог доступен офлайн.
 * Возвращает true, если данные обновились.
 */
export async function refreshCatalog(db: SqlDatabase, api: ApiClient): Promise<boolean> {
  const current = await db.first<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [
    VERSION_KEY,
  ]);
  const catalog = await api.get<TrainingCatalog | undefined>('/catalog/training', {
    headers: current ? { 'If-None-Match': `"${current.value}"` } : {},
  });
  if (!catalog) return false;
  await saveCatalog(db, catalog);
  return true;
}

export async function saveCatalog(db: SqlDatabase, catalog: TrainingCatalog): Promise<void> {
  const now = new Date().toISOString();
  await db.transaction(async (tx) => {
    // Избранное и просмотры — локальные отметки пользователя, их сохраняем.
    const favorites = new Set(
      (await tx.all<{ id: string }>('SELECT id FROM exercise_cache WHERE is_favorite = 1')).map(
        (r) => r.id,
      ),
    );
    await tx.run('DELETE FROM exercise_cache');
    for (const e of catalog.exercises) {
      await tx.run(
        `INSERT INTO exercise_cache (id, data_json, name_search, primary_muscle_id, is_favorite, server_updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          e.id,
          JSON.stringify(e),
          normalizeSearch(`${e.nameRu} ${e.nameEn}`),
          e.primaryMuscleId,
          favorites.has(e.id) ? 1 : 0,
          e.updatedAt,
        ],
      );
    }
    await tx.run("DELETE FROM program_cache WHERE owner = 'catalog'");
    for (const p of catalog.programs)
      await tx.run('INSERT INTO program_cache (id, data_json, sort_name) VALUES (?, ?, ?)', [
        p.id,
        JSON.stringify(p),
        p.name,
      ]);
    await upsert(tx, 'reference_cache', 'muscle_groups', JSON.stringify(catalog.muscleGroups));
    await upsert(tx, 'reference_cache', 'equipment', JSON.stringify(catalog.equipment));
    await setState(tx, VERSION_KEY, catalog.version);
    await setState(tx, FETCHED_KEY, now);
  });
}

async function upsert(tx: SqlExecutor, table: string, key: string, json: string) {
  await tx.run(
    `INSERT INTO ${table} (key, data_json) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET data_json = excluded.data_json`,
    [key, json],
  );
}

async function setState(tx: SqlExecutor, key: string, value: string) {
  await tx.run(
    'INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}

export interface ExerciseFilter {
  query?: string;
  muscleId?: string | null;
  location?: string | null;
  equipmentIds?: readonly string[] | null;
  favoritesOnly?: boolean;
}

export interface CachedExercise extends CatalogExercise {
  isFavorite: boolean;
}

interface ExerciseCacheRow {
  data_json: string;
  is_favorite: number;
}

function toExercise(r: ExerciseCacheRow): CachedExercise {
  return { ...(JSON.parse(r.data_json) as CatalogExercise), isFavorite: r.is_favorite === 1 };
}

export async function searchExercises(
  db: SqlExecutor,
  filter: ExerciseFilter = {},
): Promise<CachedExercise[]> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const q = filter.query ? normalizeSearch(filter.query) : '';
  if (q) {
    for (const word of q.split(' ')) {
      where.push(`name_search LIKE ? ESCAPE '\\'`);
      params.push(`%${word.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    }
  }
  if (filter.favoritesOnly) where.push('is_favorite = 1');
  const rows = await db.all<ExerciseCacheRow>(
    `SELECT data_json, is_favorite FROM exercise_cache ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY name_search`,
    params,
  );
  // Мышцы, место и оборудование хранятся внутри JSON — фильтруем после разбора.
  return rows.map(toExercise).filter((e) => {
    if (
      filter.muscleId &&
      e.primaryMuscleId !== filter.muscleId &&
      !e.secondaryMuscleIds.includes(filter.muscleId)
    )
      return false;
    if (
      filter.location &&
      filter.location !== 'mixed' &&
      !e.locations.includes(filter.location as never)
    )
      return false;
    if (filter.equipmentIds && filter.equipmentIds.length) {
      const have = new Set([...filter.equipmentIds, 'none']);
      if (!e.equipmentIds.every((id) => have.has(id))) return false;
    }
    return true;
  });
}

export async function getExercise(db: SqlExecutor, id: string): Promise<CachedExercise | null> {
  const r = await db.first<ExerciseCacheRow>(
    'SELECT data_json, is_favorite FROM exercise_cache WHERE id = ?',
    [id],
  );
  return r ? toExercise(r) : null;
}

export async function getExercisesByIds(
  db: SqlExecutor,
  ids: readonly string[],
): Promise<Map<string, CachedExercise>> {
  if (!ids.length) return new Map();
  const unique = [...new Set(ids)];
  const rows = await db.all<ExerciseCacheRow>(
    `SELECT data_json, is_favorite FROM exercise_cache WHERE id IN (${unique.map(() => '?').join(', ')})`,
    unique,
  );
  return new Map(rows.map((r) => [toExercise(r).id, toExercise(r)]));
}

export async function setFavorite(db: SqlExecutor, id: string, favorite: boolean): Promise<void> {
  await db.run('UPDATE exercise_cache SET is_favorite = ? WHERE id = ?', [favorite ? 1 : 0, id]);
}

export async function listPrograms(db: SqlExecutor): Promise<CatalogProgram[]> {
  const rows = await db.all<{ data_json: string }>(
    'SELECT data_json FROM program_cache ORDER BY sort_name',
  );
  return rows.map((r) => JSON.parse(r.data_json) as CatalogProgram);
}

export async function getProgram(db: SqlExecutor, id: string): Promise<CatalogProgram | null> {
  const r = await db.first<{ data_json: string }>(
    'SELECT data_json FROM program_cache WHERE id = ?',
    [id],
  );
  return r ? (JSON.parse(r.data_json) as CatalogProgram) : null;
}

export async function getReference(
  db: SqlExecutor,
): Promise<{ muscleGroups: MuscleGroupRef[]; equipment: EquipmentRef[] }> {
  const rows = await db.all<{ key: string; data_json: string }>(
    'SELECT key, data_json FROM reference_cache',
  );
  const get = <T>(k: string): T[] => {
    const r = rows.find((x) => x.key === k);
    return r ? (JSON.parse(r.data_json) as T[]) : [];
  };
  return { muscleGroups: get('muscle_groups'), equipment: get('equipment') };
}

export async function hasCatalog(db: SqlExecutor): Promise<boolean> {
  const r = await db.first<{ n: number }>('SELECT count(*) AS n FROM exercise_cache');
  return (r?.n ?? 0) > 0;
}
