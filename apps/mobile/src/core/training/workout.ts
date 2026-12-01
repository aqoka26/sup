import {
  adjustRestTimer,
  calculateTonnage,
  nextProgramDayIndex,
  recommendProgression,
  startRestTimer,
  toLocalDate,
  weightStepFor,
  type ProgressionRecommendation,
  type RestTimerState,
} from '@volt/calculations';
import type { CatalogExercise, CatalogProgram, LoadType, ProgramDay, SetType } from '@volt/types';
import type { ActionContext } from '../data/actions';
import type { SqlExecutor } from '../db/types';
import type { LocalWriter } from '../sync/store';

export const ACTIVE_PROGRAM_KEY = 'active_program_id';

export async function getSetting(db: SqlExecutor, key: string): Promise<string | null> {
  return (
    (await db.first<{ value: string }>('SELECT value FROM app_settings WHERE key = ?', [key]))
      ?.value ?? null
  );
}

export async function setSetting(
  db: SqlExecutor,
  key: string,
  value: string | null,
): Promise<void> {
  if (value === null) await db.run('DELETE FROM app_settings WHERE key = ?', [key]);
  else
    await db.run(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      [key, value],
    );
}

// ───────────────────────── Чтение ─────────────────────────

export interface SetRecord {
  id: string;
  setIndex: number;
  setType: SetType;
  loadType: LoadType;
  weightKg: number | null;
  reps: number | null;
  durationSec: number | null;
  rpe: number | null;
  unilateral: boolean;
  completed: boolean;
  completedAt: string | null;
}

export interface SessionExerciseRecord {
  id: string;
  exerciseId: string;
  sortOrder: number;
  repMin: number | null;
  repMax: number | null;
  restSec: number | null;
  notes: string | null;
  sets: SetRecord[];
}

export interface WorkoutRecord {
  id: string;
  name: string;
  status: 'active' | 'completed' | 'abandoned';
  programDayId: string | null;
  localDate: string;
  startedAt: string;
  finishedAt: string | null;
  pausedTotalMs: number;
  perceivedDifficulty: number | null;
  bodyweightKg: number | null;
  notes: string | null;
  rest: RestTimerState | null;
  exercises: SessionExerciseRecord[];
}

interface SessionRow {
  id: string;
  name: string;
  status: WorkoutRecord['status'];
  program_day_id: string | null;
  local_date: string;
  started_at: string;
  finished_at: string | null;
  paused_total_ms: number;
  perceived_difficulty: number | null;
  bodyweight_kg: number | null;
  notes: string | null;
  ui_state_json: string | null;
}

interface UiState {
  rest?: RestTimerState | null;
}

function parseUi(json: string | null): UiState {
  if (!json) return {};
  try {
    return JSON.parse(json) as UiState;
  } catch {
    return {};
  }
}

export async function getActiveWorkoutId(db: SqlExecutor): Promise<string | null> {
  return (
    (
      await db.first<{ id: string }>(
        "SELECT id FROM workout_sessions WHERE status = 'active' AND deleted_at IS NULL LIMIT 1",
      )
    )?.id ?? null
  );
}

export async function getWorkout(db: SqlExecutor, id: string): Promise<WorkoutRecord | null> {
  const s = await db.first<SessionRow>(
    'SELECT * FROM workout_sessions WHERE id = ? AND deleted_at IS NULL',
    [id],
  );
  if (!s) return null;
  const exRows = await db.all<{
    id: string;
    exercise_id: string | null;
    sort_order: number;
    rep_min: number | null;
    rep_max: number | null;
    rest_sec: number | null;
    notes: string | null;
  }>(
    'SELECT * FROM workout_session_exercises WHERE session_id = ? AND deleted_at IS NULL ORDER BY sort_order',
    [id],
  );
  const setRows = await db.all<{
    id: string;
    session_exercise_id: string;
    set_index: number;
    set_type: SetType;
    load_type: LoadType;
    weight_kg: number | null;
    reps: number | null;
    duration_sec: number | null;
    rpe: number | null;
    unilateral: number;
    completed: number;
    completed_at: string | null;
  }>(
    `SELECT s.* FROM workout_sets s JOIN workout_session_exercises e ON e.id = s.session_exercise_id
     WHERE e.session_id = ? AND s.deleted_at IS NULL ORDER BY s.set_index`,
    [id],
  );
  return {
    id: s.id,
    name: s.name,
    status: s.status,
    programDayId: s.program_day_id,
    localDate: s.local_date,
    startedAt: s.started_at,
    finishedAt: s.finished_at,
    pausedTotalMs: s.paused_total_ms,
    perceivedDifficulty: s.perceived_difficulty,
    bodyweightKg: s.bodyweight_kg,
    notes: s.notes,
    rest: parseUi(s.ui_state_json).rest ?? null,
    exercises: exRows
      .filter((e) => e.exercise_id)
      .map((e) => ({
        id: e.id,
        exerciseId: e.exercise_id!,
        sortOrder: e.sort_order,
        repMin: e.rep_min,
        repMax: e.rep_max,
        restSec: e.rest_sec,
        notes: e.notes,
        sets: setRows
          .filter((r) => r.session_exercise_id === e.id)
          .map((r) => ({
            id: r.id,
            setIndex: r.set_index,
            setType: r.set_type,
            loadType: r.load_type,
            weightKg: r.weight_kg,
            reps: r.reps,
            durationSec: r.duration_sec,
            rpe: r.rpe,
            unilateral: r.unilateral === 1,
            completed: r.completed === 1,
            completedAt: r.completed_at,
          })),
      })),
  };
}

export interface WorkoutSummary {
  id: string;
  name: string;
  localDate: string;
  startedAt: string;
  finishedAt: string | null;
  status: WorkoutRecord['status'];
  exerciseCount: number;
  completedSets: number;
  tonnageKg: number;
}

/** История завершённых тренировок с тоннажем (вес тела — из сессии, иначе тоннаж только внешний). */
export async function listWorkoutHistory(db: SqlExecutor, limit = 30): Promise<WorkoutSummary[]> {
  const sessions = await db.all<{ id: string }>(
    "SELECT id FROM workout_sessions WHERE status IN ('completed', 'abandoned') AND deleted_at IS NULL ORDER BY started_at DESC LIMIT ?",
    [limit],
  );
  const out: WorkoutSummary[] = [];
  for (const { id } of sessions) {
    const w = await getWorkout(db, id);
    if (!w) continue;
    out.push(summarize(w));
  }
  return out;
}

export function summarize(w: WorkoutRecord): WorkoutSummary {
  const sets = w.exercises.flatMap((e) => e.sets);
  const tonnage = calculateTonnage(
    sets.map((s) => ({
      setType: s.setType,
      loadType: s.loadType,
      weightKg: s.weightKg,
      reps: s.reps,
      unilateral: s.unilateral,
      completed: s.completed,
    })),
    { bodyweightKg: w.bodyweightKg },
  );
  return {
    id: w.id,
    name: w.name,
    localDate: w.localDate,
    startedAt: w.startedAt,
    finishedAt: w.finishedAt,
    status: w.status,
    exerciseCount: w.exercises.length,
    completedSets: sets.filter((s) => s.completed).length,
    tonnageKg: tonnage.totalKg,
  };
}

/** Рабочие подходы последней завершённой тренировки с этим упражнением. */
export async function lastPerformance(
  db: SqlExecutor,
  exerciseId: string,
  excludeSessionId: string | null = null,
): Promise<{
  sessionId: string;
  localDate: string;
  sets: {
    weightKg: number | null;
    reps: number | null;
    durationSec: number | null;
    rpe: number | null;
  }[];
} | null> {
  const last = await db.first<{ id: string; local_date: string }>(
    `SELECT w.id, w.local_date FROM workout_sessions w
     JOIN workout_session_exercises e ON e.session_id = w.id
     JOIN workout_sets s ON s.session_exercise_id = e.id
     WHERE e.exercise_id = ? AND w.status = 'completed' AND w.deleted_at IS NULL AND e.deleted_at IS NULL
       AND s.deleted_at IS NULL AND s.completed = 1 AND s.set_type <> 'warmup' AND w.id <> coalesce(?, '')
     ORDER BY w.started_at DESC LIMIT 1`,
    [exerciseId, excludeSessionId],
  );
  if (!last) return null;
  const sets = await db.all<{
    weight_kg: number | null;
    reps: number | null;
    duration_sec: number | null;
    rpe: number | null;
  }>(
    `SELECT s.weight_kg, s.reps, s.duration_sec, s.rpe FROM workout_sets s
     JOIN workout_session_exercises e ON e.id = s.session_exercise_id
     WHERE e.session_id = ? AND e.exercise_id = ? AND s.completed = 1 AND s.set_type <> 'warmup'
       AND s.deleted_at IS NULL AND e.deleted_at IS NULL ORDER BY s.set_index`,
    [last.id, exerciseId],
  );
  return {
    sessionId: last.id,
    localDate: last.local_date,
    sets: sets.map((s) => ({
      weightKg: s.weight_kg,
      reps: s.reps,
      durationSec: s.duration_sec,
      rpe: s.rpe,
    })),
  };
}

/**
 * Рекомендация нагрузки по прошлой тренировке (двойная прогрессия). Только подсказка:
 * пользователь применяет её сам.
 */
export async function progressionFor(
  db: SqlExecutor,
  exercise: CatalogExercise,
  repMin: number,
  repMax: number,
  excludeSessionId: string | null = null,
): Promise<ProgressionRecommendation | null> {
  if (exercise.tracking !== 'reps') return null;
  if (
    exercise.loadType !== 'external' &&
    exercise.loadType !== 'machine' &&
    exercise.loadType !== 'bodyweight_plus'
  )
    return null;
  const last = await lastPerformance(db, exercise.id, excludeSessionId);
  if (!last) return null;
  const sets = last.sets
    .filter((s) => s.weightKg != null && s.weightKg > 0 && s.reps != null)
    .map((s) => ({ weightKg: s.weightKg!, reps: s.reps!, rpe: s.rpe }));
  if (!sets.length) return null;
  return recommendProgression({
    repRangeMin: repMin,
    repRangeMax: repMax,
    lastSessionSets: sets,
    weightStepKg: weightStepFor(exercise.equipmentIds, exercise.loadType),
  });
}

// ───────────────────────── Запись ─────────────────────────

export class WorkoutError extends Error {
  constructor(
    readonly code: 'ACTIVE_WORKOUT_EXISTS' | 'NOT_FOUND' | 'NOT_ACTIVE' | 'EMPTY_WORKOUT',
  ) {
    super(code);
    this.name = 'WorkoutError';
  }
}

export interface PlannedExercise {
  exercise: CatalogExercise;
  sets: number;
  repMin: number;
  repMax: number;
  restSec: number | null;
}

/** Плановые значения подхода: последний рабочий вес, повторы — нижняя граница диапазона. */
function plannedSetValues(
  exercise: CatalogExercise,
  repMin: number,
  lastWeight: number | null,
): { weightKg: number | null; reps: number | null; durationSec: number | null } {
  switch (exercise.tracking) {
    case 'time':
      return { weightKg: null, reps: null, durationSec: repMin };
    case 'cardio':
      return { weightKg: null, reps: null, durationSec: repMin * 60 };
    case 'reps':
      return {
        // Вес тела без отягощения — вес не указывается; для остальных — последний рабочий вес.
        weightKg: exercise.loadType === 'bodyweight' ? null : lastWeight,
        reps: repMin,
        durationSec: null,
      };
  }
}

function setData(
  sessionExerciseId: string,
  setIndex: number,
  exercise: CatalogExercise,
  values: { weightKg: number | null; reps: number | null; durationSec: number | null },
) {
  return {
    sessionExerciseId,
    setIndex,
    setType: 'working',
    loadType: exercise.loadType,
    weightKg: values.weightKg,
    reps: values.reps,
    durationSec: values.durationSec,
    distanceM: null,
    rpe: null,
    rir: null,
    unilateral: exercise.unilateral,
    completed: false,
    completedAt: null,
  };
}

export function plannedFromProgramDay(
  day: ProgramDay,
  exercises: Map<string, CatalogExercise>,
): PlannedExercise[] {
  return day.exercises.flatMap((pe) => {
    const exercise = exercises.get(pe.exerciseId);
    return exercise
      ? [
          {
            exercise,
            sets: pe.workingSets,
            repMin: pe.repMin,
            repMax: pe.repMax,
            restSec: pe.restSec,
          },
        ]
      : [];
  });
}

/**
 * Начинает тренировку: сессия, упражнения и плановые подходы создаются одной транзакцией.
 * Одновременно может идти только одна тренировка.
 */
export async function startWorkout(
  ctx: ActionContext,
  input: {
    name: string;
    programDayId: string | null;
    planned: PlannedExercise[];
    bodyweightKg: number | null;
  },
): Promise<string> {
  if (!input.planned.length) throw new WorkoutError('EMPTY_WORKOUT');
  const at = ctx.now();
  const sessionId = ctx.newId();
  await ctx.store.write(async (w) => {
    if (await getActiveWorkoutId(w.tx)) throw new WorkoutError('ACTIVE_WORKOUT_EXISTS');
    await w.save('workout_sessions', sessionId, {
      programDayId: input.programDayId,
      name: input.name,
      status: 'active',
      localDate: toLocalDate(at, ctx.timeZone),
      startedAt: at.toISOString(),
      finishedAt: null,
      pausedTotalMs: 0,
      perceivedDifficulty: null,
      bodyweightKg: input.bodyweightKg,
      notes: null,
    });
    for (const [i, p] of input.planned.entries()) await addExerciseIn(w, ctx, sessionId, i, p);
  });
  return sessionId;
}

async function addExerciseIn(
  w: LocalWriter,
  ctx: ActionContext,
  sessionId: string,
  sortOrder: number,
  p: PlannedExercise,
): Promise<string> {
  const seId = ctx.newId();
  await w.save('workout_session_exercises', seId, {
    sessionId,
    exerciseId: p.exercise.id,
    userExerciseId: null,
    sortOrder,
    supersetGroup: null,
    repMin: p.exercise.tracking === 'reps' ? p.repMin : null,
    repMax: p.exercise.tracking === 'reps' ? Math.max(p.repMin, p.repMax) : null,
    restSec: p.restSec,
    notes: null,
  });
  const last = await lastPerformance(w.tx, p.exercise.id);
  const lastWeight =
    last?.sets.reduce<number | null>(
      (m, s) => (s.weightKg != null && (m === null || s.weightKg > m) ? s.weightKg : m),
      null,
    ) ?? null;
  for (let i = 0; i < p.sets; i++)
    await w.save(
      'workout_sets',
      ctx.newId(),
      setData(seId, i, p.exercise, plannedSetValues(p.exercise, p.repMin, lastWeight)),
    );
  return seId;
}

export async function addExerciseToWorkout(
  ctx: ActionContext,
  sessionId: string,
  p: PlannedExercise,
): Promise<void> {
  await ctx.store.write(async (w) => {
    const max = await w.tx.first<{ m: number | null }>(
      'SELECT max(sort_order) AS m FROM workout_session_exercises WHERE session_id = ? AND deleted_at IS NULL',
      [sessionId],
    );
    await addExerciseIn(w, ctx, sessionId, (max?.m ?? -1) + 1, p);
  });
}

/** Замена упражнения (например, на альтернативу из каталога): невыполненные подходы перестраиваются. */
export async function replaceExercise(
  ctx: ActionContext,
  sessionExerciseId: string,
  exercise: CatalogExercise,
): Promise<void> {
  await ctx.store.write(async (w) => {
    const sets = await w.tx.all<{ id: string; completed: number }>(
      'SELECT id, completed FROM workout_sets WHERE session_exercise_id = ? AND deleted_at IS NULL ORDER BY set_index',
      [sessionExerciseId],
    );
    if (sets.some((s) => s.completed === 1)) {
      // Выполненные подходы уже относятся к прежнему упражнению — заменяем только оставшиеся.
      throw new Error('EXERCISE_HAS_COMPLETED_SETS');
    }
    const se = await w.tx.first<{ rep_min: number | null; rep_max: number | null }>(
      'SELECT rep_min, rep_max FROM workout_session_exercises WHERE id = ?',
      [sessionExerciseId],
    );
    await w.patch('workout_session_exercises', sessionExerciseId, {
      exerciseId: exercise.id,
      repMin: exercise.tracking === 'reps' ? (se?.rep_min ?? 8) : null,
      repMax: exercise.tracking === 'reps' ? (se?.rep_max ?? se?.rep_min ?? 12) : null,
    });
    const last = await lastPerformance(w.tx, exercise.id);
    const lastWeight = last?.sets[0]?.weightKg ?? null;
    for (const [i, s] of sets.entries())
      await w.save(
        'workout_sets',
        s.id,
        setData(
          sessionExerciseId,
          i,
          exercise,
          plannedSetValues(exercise, se?.rep_min ?? 8, lastWeight),
        ),
      );
  });
}

export async function updateSet(
  ctx: ActionContext,
  setId: string,
  values: Partial<{
    weightKg: number | null;
    reps: number | null;
    durationSec: number | null;
    rpe: number | null;
  }>,
): Promise<void> {
  await ctx.store.patch('workout_sets', setId, values);
}

/**
 * Отмечает подход выполненным и запускает таймер отдыха по отметке окончания:
 * он переживёт сворачивание и перезапуск приложения.
 */
export async function completeSet(
  ctx: ActionContext,
  sessionId: string,
  setId: string,
  values: {
    weightKg: number | null;
    reps: number | null;
    durationSec: number | null;
    rpe?: number | null;
  },
  restSec: number | null,
): Promise<void> {
  const at = ctx.now();
  await ctx.store.write(async (w) => {
    await w.patch('workout_sets', setId, {
      ...values,
      completed: true,
      completedAt: at.toISOString(),
    });
    const rest = restSec && restSec > 0 ? startRestTimer(restSec, at.getTime()) : null;
    await setUi(w.tx, sessionId, { rest });
  });
}

export async function uncompleteSet(ctx: ActionContext, setId: string): Promise<void> {
  await ctx.store.patch('workout_sets', setId, { completed: false, completedAt: null });
}

export async function addSet(ctx: ActionContext, sessionExerciseId: string): Promise<void> {
  await ctx.store.write(async (w) => {
    const last = await w.tx.first<Record<string, unknown> & { set_index: number }>(
      'SELECT * FROM workout_sets WHERE session_exercise_id = ? AND deleted_at IS NULL ORDER BY set_index DESC LIMIT 1',
      [sessionExerciseId],
    );
    if (!last) throw new WorkoutError('NOT_FOUND');
    await w.save('workout_sets', ctx.newId(), {
      sessionExerciseId,
      setIndex: last.set_index + 1,
      setType: last.set_type,
      loadType: last.load_type,
      weightKg: last.weight_kg ?? null,
      reps: last.reps ?? null,
      durationSec: last.duration_sec ?? null,
      distanceM: null,
      rpe: null,
      rir: null,
      unilateral: last.unilateral === 1,
      completed: false,
      completedAt: null,
    });
  });
}

export async function removeSet(ctx: ActionContext, setId: string): Promise<void> {
  await ctx.store.remove('workout_sets', setId);
}

export async function removeExercise(ctx: ActionContext, sessionExerciseId: string): Promise<void> {
  await ctx.store.write(async (w) => {
    const sets = await w.tx.all<{ id: string }>(
      'SELECT id FROM workout_sets WHERE session_exercise_id = ? AND deleted_at IS NULL',
      [sessionExerciseId],
    );
    for (const s of sets) await w.remove('workout_sets', s.id);
    await w.remove('workout_session_exercises', sessionExerciseId);
  });
}

async function setUi(tx: SqlExecutor, sessionId: string, patch: UiState): Promise<void> {
  const row = await tx.first<{ ui_state_json: string | null }>(
    'SELECT ui_state_json FROM workout_sessions WHERE id = ?',
    [sessionId],
  );
  const next = { ...parseUi(row?.ui_state_json ?? null), ...patch };
  // ui_state_json — локальное состояние экрана, на сервер не синхронизируется.
  await tx.run('UPDATE workout_sessions SET ui_state_json = ? WHERE id = ?', [
    JSON.stringify(next),
    sessionId,
  ]);
}

export async function adjustRest(
  ctx: ActionContext,
  sessionId: string,
  deltaSec: number,
): Promise<void> {
  const w = await getWorkout(ctx.store.db, sessionId);
  if (!w?.rest) return;
  await ctx.store.db.transaction((tx) =>
    setUi(tx, sessionId, { rest: adjustRestTimer(w.rest!, deltaSec, ctx.now().getTime()) }),
  );
  ctx.store.bus.emit('sync');
}

/** Запускает таймер отдыха без отметки подхода (голосовая команда «отдых N секунд»). */
export async function startRest(
  ctx: ActionContext,
  sessionId: string,
  restSec: number,
): Promise<void> {
  await ctx.store.db.transaction((tx) =>
    setUi(tx, sessionId, { rest: startRestTimer(restSec, ctx.now().getTime()) }),
  );
  ctx.store.bus.emit('sync');
}

export async function skipRest(ctx: ActionContext, sessionId: string): Promise<void> {
  await ctx.store.db.transaction((tx) => setUi(tx, sessionId, { rest: null }));
  ctx.store.bus.emit('sync');
}

/**
 * Завершает тренировку: невыполненные плановые подходы удаляются, программа сдвигается
 * на следующий день.
 */
export async function finishWorkout(
  ctx: ActionContext,
  sessionId: string,
  input: { perceivedDifficulty: number | null; notes: string | null },
): Promise<void> {
  const at = ctx.now();
  await ctx.store.write(async (w) => {
    const s = await w.tx.first<{ status: string }>(
      'SELECT status FROM workout_sessions WHERE id = ?',
      [sessionId],
    );
    if (!s) throw new WorkoutError('NOT_FOUND');
    if (s.status !== 'active') throw new WorkoutError('NOT_ACTIVE');
    const pending = await w.tx.all<{ id: string }>(
      `SELECT s.id FROM workout_sets s JOIN workout_session_exercises e ON e.id = s.session_exercise_id
       WHERE e.session_id = ? AND s.completed = 0 AND s.deleted_at IS NULL`,
      [sessionId],
    );
    for (const p of pending) await w.remove('workout_sets', p.id);
    await w.patch('workout_sessions', sessionId, {
      status: 'completed',
      finishedAt: at.toISOString(),
      perceivedDifficulty: input.perceivedDifficulty,
      notes: input.notes,
    });
    await setUi(w.tx, sessionId, { rest: null });
  });
}

export async function abandonWorkout(ctx: ActionContext, sessionId: string): Promise<void> {
  const at = ctx.now();
  await ctx.store.write(async (w) => {
    await w.patch('workout_sessions', sessionId, {
      status: 'abandoned',
      finishedAt: at.toISOString(),
    });
    await setUi(w.tx, sessionId, { rest: null });
  });
}

/** Следующий день активной программы — после последней завершённой тренировки этой программы. */
export async function nextDayOf(
  db: SqlExecutor,
  program: CatalogProgram,
): Promise<ProgramDay | null> {
  if (!program.days.length) return null;
  const ids = program.days.map((d) => d.id);
  const last = await db.first<{ program_day_id: string }>(
    `SELECT program_day_id FROM workout_sessions WHERE status = 'completed' AND deleted_at IS NULL
       AND program_day_id IN (${ids.map(() => '?').join(', ')}) ORDER BY started_at DESC LIMIT 1`,
    ids,
  );
  const lastIndex = last
    ? (program.days.find((d) => d.id === last.program_day_id)?.dayIndex ?? null)
    : null;
  const next = nextProgramDayIndex(lastIndex, program.days.length);
  return program.days.find((d) => d.dayIndex === next) ?? program.days[0]!;
}
