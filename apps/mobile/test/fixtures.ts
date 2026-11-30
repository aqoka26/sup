import { randomUUID } from 'node:crypto';
import type { CatalogExercise } from '@volt/types';
import type { ActionContext } from '../src/core/data/actions';
import { PROFILE_ID, setupStore } from './helpers';

/** Хранилище с профилем, как после первого входа. */
export async function setup() {
  const s = await setupStore();
  const ctx: ActionContext = {
    store: s.store,
    newId: randomUUID,
    now: s.clock.now,
    timeZone: 'Europe/Moscow',
  };
  // Профиль, как после первого входа.
  await s.db.run(
    `INSERT INTO profile (id, display_name, unit_system, locale, timezone, equipment_json, food_preferences_json,
       allergies_json, dietary_restrictions_json, injuries_json, version, sync_status, updated_at)
     VALUES (?, '', 'metric', 'ru', 'Europe/Moscow', '[]', '[]', '[]', '[]', '[]', 1, 'synced', ?)`,
    [PROFILE_ID, '2026-11-01T00:00:00.000Z'],
  );
  return { ...s, ctx };
}

/** Завершённая тренировка с одним упражнением; подход — [вес, повторы, RPE?]. */
export async function seedWorkout(
  ctx: ActionContext,
  date: string,
  sets: (readonly [number, number] | readonly [number, number, number | null])[],
  exerciseId = 'ex_bench_press',
) {
  const sessionId = randomUUID();
  const sx = randomUUID();
  await ctx.store.write(async (w) => {
    await w.save('workout_sessions', sessionId, {
      programDayId: null,
      name: 'Грудь',
      status: 'completed',
      localDate: date,
      startedAt: `${date}T15:00:00.000Z`,
      finishedAt: `${date}T16:05:00.000Z`,
      pausedTotalMs: 300000,
      perceivedDifficulty: null,
      bodyweightKg: 80,
      notes: null,
    });
    await w.save('workout_session_exercises', sx, {
      sessionId,
      exerciseId,
      userExerciseId: null,
      sortOrder: 0,
      supersetGroup: null,
      repMin: null,
      repMax: null,
      restSec: null,
      notes: null,
    });
    let i = 0;
    for (const [weightKg, reps, rpe = null] of sets) {
      await w.save('workout_sets', randomUUID(), {
        sessionExerciseId: sx,
        setIndex: i++,
        setType: 'working',
        loadType: 'external',
        weightKg,
        reps,
        durationSec: null,
        distanceM: null,
        rpe,
        rir: null,
        unilateral: false,
        completed: true,
        completedAt: `${date}T15:30:00.000Z`,
      });
    }
  });
  return sessionId;
}

/** Упражнение каталога с разумными значениями по умолчанию. */
export const catalogExercise = (
  e: Partial<CatalogExercise> & { id: string; nameRu: string },
): CatalogExercise => ({
  nameEn: e.id,
  descriptionRu: null,
  primaryMuscleId: 'chest',
  secondaryMuscleIds: [],
  exerciseType: 'strength',
  loadType: 'external',
  bodyweightFactor: null,
  difficulty: 'beginner',
  movementPattern: 'push',
  bodyPosition: 'lying',
  unilateral: false,
  locations: ['gym'],
  equipmentIds: ['barbell'],
  steps: ['шаг'],
  tracking: 'reps',
  breathingRu: null,
  commonMistakes: [],
  precautions: [],
  alternativeIds: [],
  updatedAt: '2026-11-27T00:00:00.000Z',
  ...e,
});
