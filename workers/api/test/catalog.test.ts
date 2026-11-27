import { describe, expect, it } from 'vitest';
import type { TrainingCatalog } from '@volt/types';
import { call, change, guest, uuid } from './helpers';

describe('training catalog', () => {
  it('requires a session', async () => {
    expect((await call('/catalog/training')).status).toBe(401);
  });

  it('returns ≥100 published exercises with muscles, equipment, technique and alternatives', async () => {
    const u = await guest();
    const r = await call('/catalog/training', { token: u.accessToken });
    expect(r.status).toBe(200);
    const catalog = r.json as TrainingCatalog;
    expect(catalog.exercises.length).toBeGreaterThanOrEqual(100);
    expect(catalog.muscleGroups.length).toBeGreaterThan(10);

    const bench = catalog.exercises.find((e) => e.id === 'barbell_bench_press');
    expect(bench).toMatchObject({
      nameRu: 'Жим штанги лёжа',
      primaryMuscleId: 'chest',
      loadType: 'external',
      tracking: 'reps',
      locations: ['gym'],
    });
    expect(bench!.secondaryMuscleIds).toEqual(expect.arrayContaining(['triceps', 'shoulders']));
    expect(bench!.equipmentIds.sort()).toEqual(['barbell', 'bench']);
    expect(bench!.steps.length).toBeGreaterThan(0);
    expect(bench!.alternativeIds).toContain('push_up');

    const plank = catalog.exercises.find((e) => e.id === 'plank');
    expect(plank).toMatchObject({ tracking: 'time', locations: ['gym', 'home', 'outdoor'] });

    // Все ссылки внутри каталога разрешаются.
    const ids = new Set(catalog.exercises.map((e) => e.id));
    for (const e of catalog.exercises)
      for (const a of e.alternativeIds) expect(ids.has(a)).toBe(true);
    for (const p of catalog.programs)
      for (const d of p.days) for (const x of d.exercises) expect(ids.has(x.exerciseId)).toBe(true);
  });

  it('returns built-in programs with ordered days and exercises', async () => {
    const u = await guest();
    const { json } = await call('/catalog/training', { token: u.accessToken });
    const catalog = json as TrainingCatalog;
    expect(catalog.programs.length).toBeGreaterThanOrEqual(8);
    const ul = catalog.programs.find((p) => p.id === 'prog_upper_lower')!;
    expect(ul).toMatchObject({
      daysPerWeek: 4,
      level: 'intermediate',
      locations: ['gym'],
      goalType: 'muscle_gain',
    });
    expect(ul.days.map((d) => d.dayIndex)).toEqual([0, 1, 2, 3]);
    expect(ul.days[0]!.exercises[0]).toMatchObject({
      exerciseId: 'barbell_bench_press',
      sortOrder: 0,
      workingSets: 4,
    });
  });

  it('answers 304 when the client already has this catalog version', async () => {
    const u = await guest();
    const first = await call('/catalog/training', { token: u.accessToken });
    const etag = first.headers.get('ETag');
    expect(etag).toBeTruthy();
    const second = await call('/catalog/training', {
      token: u.accessToken,
      headers: { 'If-None-Match': etag! },
    });
    expect(second.status).toBe(304);
  });

  it('a workout session can reference a catalog program day and exercise', async () => {
    const u = await guest();
    const sessionId = uuid();
    const r = await call('/sync/push', {
      token: u.accessToken,
      body: {
        changes: [
          change('workout_sessions', sessionId, {
            programDayId: 'prog_upper_lower_d0',
            name: 'Верх 1',
            status: 'active',
            localDate: '2026-11-27',
            startedAt: '2026-11-27T10:00:00.000Z',
            finishedAt: null,
            pausedTotalMs: 0,
            perceivedDifficulty: null,
            bodyweightKg: null,
            notes: null,
          }),
          change('workout_session_exercises', uuid(), {
            sessionId,
            exerciseId: 'barbell_bench_press',
            userExerciseId: null,
            sortOrder: 0,
            supersetGroup: null,
            repMin: 6,
            repMax: 10,
            restSec: 150,
            notes: null,
          }),
        ],
      },
    });
    expect(r.json.results.map((x: { status: string }) => x.status)).toEqual(['applied', 'applied']);
  });
});
