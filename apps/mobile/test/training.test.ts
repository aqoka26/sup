import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { CatalogExercise, CatalogProgram, TrainingCatalog } from '@volt/types';
import type { ActionContext } from '../src/core/data/actions';
import { SyncEngine } from '../src/core/sync/engine';
import {
  getExercise,
  getProgram,
  saveCatalog,
  searchExercises,
  setFavorite,
} from '../src/core/training/catalog';
import {
  abandonWorkout,
  addSet,
  completeSet,
  finishWorkout,
  getActiveWorkoutId,
  getWorkout,
  listWorkoutHistory,
  nextDayOf,
  plannedFromProgramDay,
  progressionFor,
  removeSet,
  replaceExercise,
  startWorkout,
  WorkoutError,
} from '../src/core/training/workout';
import { FakeSyncServer } from './fake-server';
import { setupStore } from './helpers';

const ex = (e: Partial<CatalogExercise> & { id: string; nameRu: string }): CatalogExercise => ({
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
  equipmentIds: ['barbell', 'bench'],
  steps: ['шаг'],
  tracking: 'reps',
  breathingRu: null,
  commonMistakes: [],
  precautions: [],
  alternativeIds: [],
  updatedAt: '2026-11-27T00:00:00.000Z',
  ...e,
});

const bench = ex({
  id: 'barbell_bench_press',
  nameRu: 'Жим штанги лёжа',
  nameEn: 'Barbell bench press',
  secondaryMuscleIds: ['triceps'],
  alternativeIds: ['push_up'],
});
const pushUp = ex({
  id: 'push_up',
  nameRu: 'Отжимания от пола',
  nameEn: 'Push-up',
  loadType: 'bodyweight',
  bodyweightFactor: 0.64,
  equipmentIds: ['none'],
  locations: ['gym', 'home', 'outdoor'],
});
const plank = ex({
  id: 'plank',
  nameRu: 'Планка',
  nameEn: 'Plank',
  primaryMuscleId: 'abs',
  loadType: 'bodyweight',
  tracking: 'time',
  equipmentIds: ['none'],
  locations: ['gym', 'home', 'outdoor'],
});
const row = ex({
  id: 'dumbbell_row',
  nameRu: 'Тяга гантели одной рукой',
  nameEn: 'One-arm dumbbell row',
  primaryMuscleId: 'lats',
  equipmentIds: ['dumbbell', 'bench'],
  locations: ['gym', 'home'],
});

const program: CatalogProgram = {
  id: 'prog_test',
  name: 'Тест',
  description: null,
  splitType: 'full_body',
  goalType: 'muscle_gain',
  durationWeeks: 8,
  level: 'beginner',
  locations: ['gym'],
  daysPerWeek: 2,
  days: [
    {
      id: 'prog_test_d0',
      dayIndex: 0,
      name: 'День A',
      exercises: [
        {
          id: 'x0',
          exerciseId: 'barbell_bench_press',
          sortOrder: 0,
          workingSets: 3,
          repMin: 6,
          repMax: 10,
          restSec: 120,
          targetRpe: null,
          notes: null,
        },
        {
          id: 'x1',
          exerciseId: 'plank',
          sortOrder: 1,
          workingSets: 2,
          repMin: 30,
          repMax: 45,
          restSec: 60,
          targetRpe: null,
          notes: null,
        },
      ],
    },
    {
      id: 'prog_test_d1',
      dayIndex: 1,
      name: 'День B',
      exercises: [
        {
          id: 'x2',
          exerciseId: 'dumbbell_row',
          sortOrder: 0,
          workingSets: 3,
          repMin: 8,
          repMax: 12,
          restSec: 90,
          targetRpe: null,
          notes: null,
        },
      ],
    },
  ],
};

const catalog: TrainingCatalog = {
  version: 'v1',
  muscleGroups: [],
  equipment: [],
  exercises: [bench, pushUp, plank, row],
  programs: [program],
};

async function setup() {
  const s = await setupStore();
  await saveCatalog(s.db, catalog);
  const ctx: ActionContext = {
    store: s.store,
    newId: randomUUID,
    now: s.clock.now,
    timeZone: 'Europe/Moscow',
  };
  const exercises = new Map(catalog.exercises.map((e) => [e.id, e]));
  return { ...s, ctx, exercises };
}

describe('catalog cache', () => {
  it('searches by Russian or English name, muscle, place and equipment', async () => {
    const { db } = await setup();
    expect((await searchExercises(db, { query: 'жим штанги' })).map((e) => e.id)).toEqual([
      'barbell_bench_press',
    ]);
    // Поиск по подстроке: «жим» находит и «отжимания».
    expect((await searchExercises(db, { query: 'ЖИМ' })).map((e) => e.id)).toEqual([
      'barbell_bench_press',
      'push_up',
    ]);
    expect((await searchExercises(db, { query: 'PUSH' })).map((e) => e.id)).toEqual(['push_up']);
    expect((await searchExercises(db, { muscleId: 'triceps' })).map((e) => e.id)).toEqual([
      'barbell_bench_press',
    ]);
    expect((await searchExercises(db, { location: 'home' })).map((e) => e.id).sort()).toEqual([
      'dumbbell_row',
      'plank',
      'push_up',
    ]);
    expect(
      (await searchExercises(db, { equipmentIds: ['dumbbell', 'bench'] })).map((e) => e.id).sort(),
    ).toEqual(['dumbbell_row', 'plank', 'push_up']);
    expect(await searchExercises(db, { query: '50%_' })).toEqual([]);
  });

  it('keeps favorites when the catalog is refreshed', async () => {
    const { db } = await setup();
    await setFavorite(db, 'plank', true);
    await saveCatalog(db, { ...catalog, version: 'v2' });
    expect((await getExercise(db, 'plank'))?.isFavorite).toBe(true);
    expect((await searchExercises(db, { favoritesOnly: true })).map((e) => e.id)).toEqual([
      'plank',
    ]);
    expect((await getProgram(db, 'prog_test'))?.days).toHaveLength(2);
  });
});

describe('workout', () => {
  it('starts a program day with planned sets (time-based exercises get duration)', async () => {
    const { ctx, db, exercises } = await setup();
    const id = await startWorkout(ctx, {
      name: 'День A',
      programDayId: 'prog_test_d0',
      planned: plannedFromProgramDay(program.days[0]!, exercises),
      bodyweightKg: 80,
    });
    const w = (await getWorkout(db, id))!;
    expect(w).toMatchObject({ status: 'active', localDate: '2026-11-27', bodyweightKg: 80 });
    expect(w.exercises.map((e) => [e.exerciseId, e.sets.length])).toEqual([
      ['barbell_bench_press', 3],
      ['plank', 2],
    ]);
    expect(w.exercises[0]!.sets[0]).toMatchObject({ reps: 6, weightKg: null, completed: false });
    expect(w.exercises[1]!.sets[0]).toMatchObject({ reps: null, durationSec: 30 });
    expect(w.exercises[1]).toMatchObject({ repMin: null, repMax: null });
  });

  it('allows only one active workout', async () => {
    const { ctx, exercises } = await setup();
    const planned = plannedFromProgramDay(program.days[0]!, exercises);
    await startWorkout(ctx, { name: 'A', programDayId: null, planned, bodyweightKg: null });
    await expect(
      startWorkout(ctx, { name: 'B', programDayId: null, planned, bodyweightKg: null }),
    ).rejects.toBeInstanceOf(WorkoutError);
  });

  it('completing a set starts a rest timer that survives reopening (stored by end time)', async () => {
    const { ctx, db, exercises, clock } = await setup();
    const id = await startWorkout(ctx, {
      name: 'A',
      programDayId: null,
      planned: plannedFromProgramDay(program.days[0]!, exercises),
      bodyweightKg: null,
    });
    const set = (await getWorkout(db, id))!.exercises[0]!.sets[0]!;
    await completeSet(ctx, id, set.id, { weightKg: 60, reps: 8, durationSec: null }, 120);
    const w = (await getWorkout(db, id))!;
    expect(w.exercises[0]!.sets[0]).toMatchObject({ completed: true, weightKg: 60, reps: 8 });
    expect(w.rest?.endsAtMs).toBe(clock.ms + 120_000);
    // «Перезапуск»: активная тренировка находится заново.
    expect(await getActiveWorkoutId(db)).toBe(id);
  });

  it('finishing removes unfinished planned sets, computes tonnage and moves the program to the next day', async () => {
    const { ctx, db, exercises, clock } = await setup();
    const id = await startWorkout(ctx, {
      name: 'День A',
      programDayId: 'prog_test_d0',
      planned: plannedFromProgramDay(program.days[0]!, exercises),
      bodyweightKg: 80,
    });
    const w = (await getWorkout(db, id))!;
    await completeSet(
      ctx,
      id,
      w.exercises[0]!.sets[0]!.id,
      { weightKg: 60, reps: 10, durationSec: null },
      120,
    );
    await completeSet(
      ctx,
      id,
      w.exercises[0]!.sets[1]!.id,
      { weightKg: 60, reps: 10, durationSec: null },
      120,
    );
    await addSet(ctx, w.exercises[0]!.id);
    await removeSet(ctx, w.exercises[0]!.sets[2]!.id);
    clock.advance(45 * 60_000);
    await finishWorkout(ctx, id, { perceivedDifficulty: 7, notes: null });

    const done = (await getWorkout(db, id))!;
    expect(done).toMatchObject({ status: 'completed', perceivedDifficulty: 7, rest: null });
    expect(done.exercises.flatMap((e) => e.sets).every((s) => s.completed)).toBe(true);
    const [summary] = await listWorkoutHistory(db);
    expect(summary).toMatchObject({ id, completedSets: 2, tonnageKg: 1200 });
    expect((await nextDayOf(db, program))?.id).toBe('prog_test_d1');
    expect(await getActiveWorkoutId(db)).toBeNull();
  });

  it('prefills last working weight and recommends progression only as a suggestion', async () => {
    const { ctx, db, exercises } = await setup();
    const planned = plannedFromProgramDay(program.days[0]!, exercises);
    const first = await startWorkout(ctx, {
      name: 'A',
      programDayId: 'prog_test_d0',
      planned,
      bodyweightKg: null,
    });
    const w1 = (await getWorkout(db, first))!;
    for (const s of w1.exercises[0]!.sets)
      await completeSet(
        ctx,
        first,
        s.id,
        { weightKg: 60, reps: 10, durationSec: null, rpe: 7 },
        null,
      );
    await finishWorkout(ctx, first, { perceivedDifficulty: null, notes: null });

    const rec = await progressionFor(db, bench, 6, 10);
    expect(rec).toMatchObject({
      action: 'increase_weight',
      suggestedWeightKg: 62.5,
      requiresConfirmation: true,
    });

    const second = await startWorkout(ctx, {
      name: 'A',
      programDayId: 'prog_test_d0',
      planned,
      bodyweightKg: null,
    });
    const w2 = (await getWorkout(db, second))!;
    // Предзаполняется прошлый вес, а не рекомендация.
    expect(w2.exercises[0]!.sets.map((s) => s.weightKg)).toEqual([60, 60, 60]);
  });

  it('replaces an exercise with an alternative before any set is done', async () => {
    const { ctx, db, exercises } = await setup();
    const id = await startWorkout(ctx, {
      name: 'A',
      programDayId: null,
      planned: plannedFromProgramDay(program.days[0]!, exercises),
      bodyweightKg: null,
    });
    const se = (await getWorkout(db, id))!.exercises[0]!;
    await replaceExercise(ctx, se.id, pushUp);
    const w = (await getWorkout(db, id))!;
    expect(w.exercises[0]).toMatchObject({ exerciseId: 'push_up', repMin: 6, repMax: 10 });
    expect(
      w.exercises[0]!.sets.every((s) => s.loadType === 'bodyweight' && s.weightKg === null),
    ).toBe(true);
  });

  it('abandoned workouts are kept in history but do not advance the program', async () => {
    const { ctx, db, exercises } = await setup();
    const id = await startWorkout(ctx, {
      name: 'A',
      programDayId: 'prog_test_d0',
      planned: plannedFromProgramDay(program.days[0]!, exercises),
      bodyweightKg: null,
    });
    await abandonWorkout(ctx, id);
    expect((await listWorkoutHistory(db))[0]).toMatchObject({ status: 'abandoned' });
    expect((await nextDayOf(db, program))?.id).toBe('prog_test_d0');
  });

  it('the whole workout syncs to the server in a valid order', async () => {
    const { ctx, db, exercises } = await setup();
    const server = new FakeSyncServer();
    const engine = new SyncEngine({ db, transport: server, newId: randomUUID });
    const id = await startWorkout(ctx, {
      name: 'A',
      programDayId: 'prog_test_d0',
      planned: plannedFromProgramDay(program.days[0]!, exercises),
      bodyweightKg: null,
    });
    const w = (await getWorkout(db, id))!;
    await completeSet(
      ctx,
      id,
      w.exercises[0]!.sets[0]!.id,
      { weightKg: 60, reps: 8, durationSec: null },
      90,
    );
    await finishWorkout(ctx, id, { perceivedDifficulty: 6, notes: 'ok' });
    const summary = await engine.push();
    expect(summary.rejected).toBe(0);
    const entities = server.pushes.flat().map((c) => c.entity);
    expect(entities.indexOf('workout_sessions')).toBeLessThan(
      entities.indexOf('workout_session_exercises'),
    );
    expect(entities.indexOf('workout_session_exercises')).toBeLessThan(
      entities.indexOf('workout_sets'),
    );
    expect(server.rows.get(id)?.data).toMatchObject({
      status: 'completed',
      perceivedDifficulty: 6,
    });
  });
});
