import { describe, expect, it } from 'vitest';
import { loadMuscleMap } from '../src/core/progress/muscles';
import { saveCatalog } from '../src/core/training/catalog';
import { catalogExercise, seedWorkout, setup } from './fixtures';

describe('карта мышечной нагрузки на устройстве', () => {
  it('берёт мышцы из каталога и пропускает упражнения без данных', async () => {
    const { db, ctx } = await setup();
    await saveCatalog(db, {
      version: 'v1',
      muscleGroups: [],
      equipment: [],
      programs: [],
      exercises: [
        catalogExercise({
          id: 'bench',
          nameRu: 'Жим лёжа',
          secondaryMuscleIds: ['triceps', 'shoulders'],
        }),
      ],
    });
    await seedWorkout(
      ctx,
      '2026-11-25',
      [
        [80, 8],
        [80, 8, 9],
      ],
      'bench',
    );
    await seedWorkout(ctx, '2026-11-10', [[70, 10]], 'bench');
    await seedWorkout(ctx, '2026-11-25', [[50, 10]], 'unknown_exercise');

    const week = await loadMuscleMap(db, 'week', '2026-11-27');
    expect(week.get('chest')).toMatchObject({
      primarySets: 2,
      effectiveSets: 2.1,
      level: 'moderate',
      exerciseIds: ['bench'],
    });
    expect(week.get('triceps')).toMatchObject({ secondarySets: 2, effectiveSets: 1.05 });
    expect([...week.keys()].sort()).toEqual(['chest', 'shoulders', 'triceps']);

    expect((await loadMuscleMap(db, 'month', '2026-11-27')).get('chest')!.primarySets).toBe(3);
    expect((await loadMuscleMap(db, 'day', '2026-11-27')).size).toBe(0);
  });
});
