import {
  aggregateByDay,
  calculateTonnage,
  exerciseRecords,
  measurementSeries,
  movingAverage,
  trainedExercises,
  type DatedValue,
  type ExerciseRecords,
  type StrengthSet,
} from '@volt/calculations';
import type { LoadType, SetType } from '@volt/types';
import type { SqlExecutor } from '../db/types';
import {
  listMeasurementsSince,
  type MeasurementMetric,
  type MeasurementSide,
} from './measurements';

/**
 * Ряды для графиков прогресса. Все ряды содержат только дни с данными:
 * отсутствие записи не превращается в ноль.
 */
export type ChartMetric =
  | { kind: 'measurement'; metric: MeasurementMetric; side: MeasurementSide }
  | { kind: 'e1rm'; exerciseId: string }
  | { kind: 'daily'; metric: DailyMetric };

export type DailyMetric =
  | 'calories'
  | 'protein'
  | 'water'
  | 'tonnage'
  | 'sets'
  | 'workout_minutes'
  | 'steps'
  | 'sleep_hours';

/** Как сравнивать периоды для показателя. */
export const DAILY_AGGREGATION: Record<DailyMetric, 'mean' | 'sum'> = {
  calories: 'mean',
  protein: 'mean',
  water: 'mean',
  tonnage: 'sum',
  sets: 'sum',
  workout_minutes: 'sum',
  steps: 'mean',
  sleep_hours: 'mean',
};

export interface ChartSeries {
  points: DatedValue[];
  /** Скользящее среднее за 7 дней — только для веса. */
  trend: DatedValue[] | null;
}

export async function loadSeries(
  db: SqlExecutor,
  metric: ChartMetric,
  fromDate: string | null,
): Promise<ChartSeries> {
  if (metric.kind === 'measurement') {
    const ms = await listMeasurementsSince(db, fromDate);
    const points = measurementSeries(ms, metric.metric, metric.side);
    return { points, trend: metric.metric === 'weight' ? movingAverage(points, 7) : null };
  }
  if (metric.kind === 'e1rm') {
    const sets = await loadStrengthSets(db, fromDate, metric.exerciseId);
    return { points: exerciseRecords(metric.exerciseId, sets).e1rmByDay, trend: null };
  }
  return { points: await loadDaily(db, metric.metric, fromDate), trend: null };
}

async function loadDaily(
  db: SqlExecutor,
  metric: DailyMetric,
  fromDate: string | null,
): Promise<DatedValue[]> {
  const since = [fromDate, fromDate];
  switch (metric) {
    case 'calories':
    case 'protein': {
      // День считается заполненным, если есть хотя бы одна запись; null-калорийность не равна нулю.
      const col = metric === 'calories' ? 'calories' : 'protein_g';
      const rows = await db.all<{ d: string; v: number | null; n: number }>(
        `SELECT local_date AS d, sum(${col}) AS v, count(${col}) AS n FROM food_entries
         WHERE deleted_at IS NULL AND (? IS NULL OR local_date >= ?) GROUP BY local_date ORDER BY local_date`,
        since,
      );
      return rows
        .filter((r) => r.n > 0 && r.v !== null)
        .map((r) => ({ date: r.d, value: Math.round(r.v!) }));
    }
    case 'water': {
      const rows = await db.all<{ d: string; v: number }>(
        `SELECT local_date AS d, sum(amount_ml) AS v FROM water_entries
         WHERE deleted_at IS NULL AND (? IS NULL OR local_date >= ?) GROUP BY local_date ORDER BY local_date`,
        since,
      );
      return rows.map((r) => ({ date: r.d, value: r.v }));
    }
    case 'steps':
    case 'sleep_hours': {
      const col = metric === 'steps' ? 'steps' : 'sleep_minutes';
      const rows = await db.all<{ d: string; v: number }>(
        `SELECT local_date AS d, ${col} AS v FROM recovery_entries
         WHERE deleted_at IS NULL AND ${col} IS NOT NULL AND (? IS NULL OR local_date >= ?) ORDER BY local_date`,
        since,
      );
      return aggregateByDay(
        rows.map((r) => ({
          date: r.d,
          value: metric === 'steps' ? r.v : Math.round((r.v / 60) * 10) / 10,
        })),
        'last',
      );
    }
    case 'workout_minutes': {
      const rows = await db.all<{ d: string; s: string; f: string; p: number }>(
        `SELECT local_date AS d, started_at AS s, finished_at AS f, paused_total_ms AS p FROM workout_sessions
         WHERE deleted_at IS NULL AND status = 'completed' AND finished_at IS NOT NULL
           AND (? IS NULL OR local_date >= ?)`,
        since,
      );
      return aggregateByDay(
        rows.map((r) => ({
          date: r.d,
          value: Math.max(0, Math.round((Date.parse(r.f) - Date.parse(r.s) - r.p) / 60000)),
        })),
        'sum',
      );
    }
    case 'tonnage':
    case 'sets': {
      const sets = await loadSessionSets(db, fromDate);
      const byDay = new Map<string, { bw: number | null; sets: SessionSetRow[] }>();
      for (const s of sets) {
        const day = byDay.get(s.local_date) ?? { bw: s.bodyweight_kg, sets: [] };
        day.sets.push(s);
        byDay.set(s.local_date, day);
      }
      return [...byDay.entries()]
        .map(([date, day]) => {
          const t = calculateTonnage(
            day.sets.map((s) => ({
              setType: s.set_type,
              loadType: s.load_type,
              weightKg: s.weight_kg,
              reps: s.reps,
              unilateral: s.unilateral === 1,
              completed: true,
            })),
            { bodyweightKg: day.bw },
          );
          return { date, value: metric === 'sets' ? t.workingSets : t.totalKg };
        })
        .filter((p) => p.value > 0)
        .sort((a, b) => a.date.localeCompare(b.date));
    }
  }
}

interface SessionSetRow {
  local_date: string;
  bodyweight_kg: number | null;
  exercise_id: string | null;
  set_type: SetType;
  load_type: LoadType;
  weight_kg: number | null;
  reps: number | null;
  unilateral: number;
}

async function loadSessionSets(
  db: SqlExecutor,
  fromDate: string | null,
  exerciseId?: string,
): Promise<SessionSetRow[]> {
  return db.all<SessionSetRow>(
    `SELECT w.local_date, w.bodyweight_kg, e.exercise_id, s.set_type, s.load_type, s.weight_kg, s.reps, s.unilateral
     FROM workout_sets s
     JOIN workout_session_exercises e ON e.id = s.session_exercise_id
     JOIN workout_sessions w ON w.id = e.session_id
     WHERE s.deleted_at IS NULL AND e.deleted_at IS NULL AND w.deleted_at IS NULL
       AND w.status = 'completed' AND s.completed = 1
       AND (? IS NULL OR w.local_date >= ?) AND (? IS NULL OR e.exercise_id = ?)
     ORDER BY w.local_date, s.set_index`,
    [fromDate, fromDate, exerciseId ?? null, exerciseId ?? null],
  );
}

export async function loadStrengthSets(
  db: SqlExecutor,
  fromDate: string | null,
  exerciseId?: string,
): Promise<StrengthSet[]> {
  const rows = await loadSessionSets(db, fromDate, exerciseId);
  return rows
    .filter((r): r is SessionSetRow & { exercise_id: string } => r.exercise_id !== null)
    .map((r) => ({
      exerciseId: r.exercise_id,
      localDate: r.local_date,
      setType: r.set_type,
      loadType: r.load_type,
      weightKg: r.weight_kg,
      reps: r.reps,
      completed: true,
    }));
}

/** Личные рекорды по всем упражнениям с рабочими подходами (от самых частых). */
export async function loadPersonalRecords(db: SqlExecutor, limit = 30): Promise<ExerciseRecords[]> {
  const sets = await loadStrengthSets(db, null);
  return trainedExercises(sets)
    .slice(0, limit)
    .map((id) => exerciseRecords(id, sets));
}
