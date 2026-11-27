/**
 * Local-first storage (expo-sqlite). Every write lands here first so the diary
 * works offline; rows carry `synced = 0` until pushed to Supabase by sync().
 * Row ids are client-generated UUIDs, so the same id is used in Postgres.
 */
import * as SQLite from 'expo-sqlite';
import { supabase, ensureSession } from './supabase';

export const db = SQLite.openDatabaseSync('sup.db');

db.execSync(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS food_entries (
  id TEXT PRIMARY KEY NOT NULL, eaten_on TEXT NOT NULL, meal TEXT NOT NULL, name TEXT NOT NULL,
  barcode TEXT, grams REAL NOT NULL, calories REAL NOT NULL, protein REAL NOT NULL, fats REAL NOT NULL,
  carbs REAL NOT NULL, source TEXT, created_at TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS food_by_day ON food_entries (eaten_on);
CREATE TABLE IF NOT EXISTS water_logs (
  id TEXT PRIMARY KEY NOT NULL, logged_on TEXT NOT NULL, amount_ml INTEGER NOT NULL,
  created_at TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS workout_sessions (
  id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT,
  tonnage_kg REAL NOT NULL, sets TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS body_measurements (
  id TEXT PRIMARY KEY NOT NULL, measured_on TEXT NOT NULL, weight_kg REAL, body_fat_pct REAL,
  chest_cm REAL, waist_cm REAL, hips_cm REAL, biceps_cm REAL, forearm_cm REAL, quads_cm REAL, calves_cm REAL,
  synced INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS strength_records (
  id TEXT PRIMARY KEY NOT NULL, lift TEXT NOT NULL, one_rm_kg REAL NOT NULL, recorded_on TEXT NOT NULL,
  synced INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS progress_photos (
  id TEXT PRIMARY KEY NOT NULL, taken_on TEXT NOT NULL, weight_kg REAL, local_uri TEXT NOT NULL, note TEXT,
  synced INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS pending_deletes (tbl TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (tbl, id));
`);

export type SyncedTable =
  | 'food_entries'
  | 'water_logs'
  | 'workout_sessions'
  | 'body_measurements'
  | 'strength_records'
  | 'progress_photos';

const SYNCED_TABLES: SyncedTable[] = [
  'food_entries',
  'water_logs',
  'workout_sessions',
  'body_measurements',
  'strength_records',
  'progress_photos',
];

export function uuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Local calendar date as YYYY-MM-DD. */
export function today(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function kvGet<T>(key: string, fallback: T): T {
  const row = db.getFirstSync<{ value: string }>('SELECT value FROM kv WHERE key = ?', key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function kvSet(key: string, value: unknown): void {
  db.runSync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', key, JSON.stringify(value));
}

type Row = Record<string, string | number | null>;

export function insertRow(table: SyncedTable, row: Row): void {
  const cols = Object.keys(row);
  db.runSync(
    `INSERT OR REPLACE INTO ${table} (${cols.join(', ')}, synced) VALUES (${cols.map(() => '?').join(', ')}, 0)`,
    ...cols.map((c) => row[c]),
  );
  scheduleSync();
}

export function deleteRow(table: SyncedTable, id: string): void {
  db.runSync(`DELETE FROM ${table} WHERE id = ?`, id);
  db.runSync('INSERT OR IGNORE INTO pending_deletes (tbl, id) VALUES (?, ?)', table, id);
  scheduleSync();
}

export function selectAll<T>(sql: string, ...params: (string | number)[]): T[] {
  return db.getAllSync<T>(sql, ...params);
}

// ───────────── Supabase sync ─────────────

let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;

export function scheduleSync(delayMs = 1500): void {
  if (!supabase) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void sync(), delayMs);
}

/** Pushes unsynced rows and deletions. Safe to call any time; no-op offline. */
export async function sync(): Promise<void> {
  if (!supabase || running) return;
  running = true;
  try {
    const userId = await ensureSession();
    if (!userId) return;

    const profile = kvGet<Record<string, unknown> | null>('profile_remote', null);
    if (profile && kvGet('profile_dirty', false)) {
      const { error } = await supabase.from('profiles').upsert({ id: userId, ...profile });
      if (!error) kvSet('profile_dirty', false);
    }

    for (const table of SYNCED_TABLES) {
      const rows = db.getAllSync<Row>(`SELECT * FROM ${table} WHERE synced = 0 LIMIT 200`);
      if (rows.length === 0) continue;
      const payload = rows.map(({ synced: _s, ...r }) => ({
        ...r,
        user_id: userId,
        ...(table === 'workout_sessions' ? { sets: JSON.parse(String(r.sets)) } : {}),
      }));
      const { error } = await supabase.from(table).upsert(payload);
      if (error) {
        console.warn(`[sync] ${table}:`, error.message);
        continue;
      }
      db.withTransactionSync(() => {
        for (const r of rows) db.runSync(`UPDATE ${table} SET synced = 1 WHERE id = ?`, String(r.id));
      });
    }

    const deletes = db.getAllSync<{ tbl: SyncedTable; id: string }>('SELECT tbl, id FROM pending_deletes');
    for (const d of deletes) {
      const { error } = await supabase.from(d.tbl).delete().eq('id', d.id);
      if (!error) db.runSync('DELETE FROM pending_deletes WHERE tbl = ? AND id = ?', d.tbl, d.id);
    }
  } catch (e) {
    console.warn('[sync] failed', e);
  } finally {
    running = false;
  }
}
