import {
  addDays,
  muscleLoad,
  PERIOD_LENGTH_DAYS,
  type MuscleLoad,
  type MuscleMapPeriod,
  type MuscleSet,
} from '@volt/calculations';
import type { CatalogExercise, SetType } from '@volt/types';
import type { SqlExecutor } from '../db/types';

interface Row {
  local_date: string;
  exercise_id: string;
  set_type: SetType;
  rpe: number | null;
  data_json: string;
}

/**
 * Завершённые подходы завершённых тренировок с мышцами из каталога упражнений.
 * Подходы упражнений, которых нет в локальном каталоге, пропускаются: без данных о мышцах
 * их нельзя честно распределить по карте.
 */
export async function loadMuscleSets(db: SqlExecutor, fromDate: string): Promise<MuscleSet[]> {
  const rows = await db.all<Row>(
    `SELECT w.local_date, e.exercise_id, s.set_type, s.rpe, c.data_json
     FROM workout_sets s
     JOIN workout_session_exercises e ON e.id = s.session_exercise_id
     JOIN workout_sessions w ON w.id = e.session_id
     JOIN exercise_cache c ON c.id = e.exercise_id
     WHERE s.deleted_at IS NULL AND e.deleted_at IS NULL AND w.deleted_at IS NULL
       AND w.status = 'completed' AND s.completed = 1 AND w.local_date >= ?
     ORDER BY w.local_date, s.set_index`,
    [fromDate],
  );
  const muscles = new Map<
    string,
    Pick<CatalogExercise, 'primaryMuscleId' | 'secondaryMuscleIds'>
  >();
  return rows.map((r) => {
    let m = muscles.get(r.exercise_id);
    if (!m) {
      const ex = JSON.parse(r.data_json) as CatalogExercise;
      m = { primaryMuscleId: ex.primaryMuscleId, secondaryMuscleIds: ex.secondaryMuscleIds ?? [] };
      muscles.set(r.exercise_id, m);
    }
    return {
      localDate: r.local_date,
      exerciseId: r.exercise_id,
      primaryMuscleId: m.primaryMuscleId,
      secondaryMuscleIds: m.secondaryMuscleIds,
      setType: r.set_type,
      completed: true,
      rpe: r.rpe,
    };
  });
}

export async function loadMuscleMap(
  db: SqlExecutor,
  period: MuscleMapPeriod,
  today: string,
): Promise<Map<string, MuscleLoad>> {
  const from = addDays(today, -(PERIOD_LENGTH_DAYS[period] - 1));
  return muscleLoad(await loadMuscleSets(db, from), period, today);
}
