import type { BodyMeasurementData, GoalData, ProfileData, WaterEntryData } from '@volt/validation';
import type { SqlExecutor } from '../db/types';
import { rowToData } from '../sync/entities';

export interface Versioned {
  id: string;
  version: number;
  syncStatus: string;
}

export type ProfileRecord = ProfileData & Versioned;
export type GoalRecord = GoalData & Versioned;
export type WaterRecord = WaterEntryData & Versioned;
export type MeasurementRecord = BodyMeasurementData & Versioned;

interface BaseRow extends Record<string, unknown> {
  id: string;
  version: number;
  sync_status: string;
}

function meta(row: BaseRow): Versioned {
  return { id: row.id, version: row.version, syncStatus: row.sync_status };
}

export async function getProfile(db: SqlExecutor): Promise<ProfileRecord | null> {
  const row = await db.first<BaseRow>(
    'SELECT * FROM profile WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1',
  );
  return row ? { ...(rowToData('profiles', row) as ProfileData), ...meta(row) } : null;
}

export async function getActiveGoal(db: SqlExecutor): Promise<GoalRecord | null> {
  const row = await db.first<BaseRow>(
    'SELECT * FROM user_goals WHERE is_active = 1 AND deleted_at IS NULL ORDER BY started_at DESC LIMIT 1',
  );
  return row ? { ...(rowToData('user_goals', row) as GoalData), ...meta(row) } : null;
}

export async function listWaterForDay(db: SqlExecutor, localDate: string): Promise<WaterRecord[]> {
  const rows = await db.all<BaseRow>(
    'SELECT * FROM water_entries WHERE local_date = ? AND deleted_at IS NULL ORDER BY consumed_at',
    [localDate],
  );
  return rows.map((r) => ({ ...(rowToData('water_entries', r) as WaterEntryData), ...meta(r) }));
}

export async function listMeasurements(db: SqlExecutor, limit = 30): Promise<MeasurementRecord[]> {
  const rows = await db.all<BaseRow>(
    'SELECT * FROM body_measurements WHERE deleted_at IS NULL ORDER BY measured_at DESC LIMIT ?',
    [limit],
  );
  return rows.map((r) => ({
    ...(rowToData('body_measurements', r) as BodyMeasurementData),
    ...meta(r),
  }));
}

/** Последний записанный вес (кг) из замеров. */
export function latestWeightKg(measurements: readonly MeasurementRecord[]): number | null {
  for (const m of measurements) {
    const w = m.values.find((v) => v.metric === 'weight');
    if (w) return w.unit === 'lb' ? Math.round(w.value * 0.45359237 * 10) / 10 : w.value;
  }
  return null;
}

export interface DayNutritionTotals {
  calories: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
}

export async function getDayNutrition(
  db: SqlExecutor,
  localDate: string,
): Promise<DayNutritionTotals> {
  const row = await db.first<{ cal: number; p: number; f: number; c: number }>(
    `SELECT coalesce(sum(calories), 0) AS cal, coalesce(sum(protein_g), 0) AS p,
            coalesce(sum(fat_g), 0) AS f, coalesce(sum(carbs_g), 0) AS c
     FROM food_entries WHERE local_date = ? AND deleted_at IS NULL`,
    [localDate],
  );
  return {
    calories: row?.cal ?? 0,
    proteinG: row?.p ?? 0,
    fatG: row?.f ?? 0,
    carbsG: row?.c ?? 0,
  };
}
