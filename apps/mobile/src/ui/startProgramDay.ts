import type { CatalogProgram, ProgramDay } from '@volt/types';
import { router } from 'expo-router';
import type { ActionContext } from '../core/data/actions';
import { getProfile } from '../core/data/queries';
import { getExercisesByIds } from '../core/training/catalog';
import { plannedFromProgramDay, startWorkout } from '../core/training/workout';

/** Начинает день программы и открывает экран тренировки. */
export async function startProgramDay(
  actions: ActionContext,
  program: CatalogProgram,
  day: ProgramDay,
): Promise<void> {
  const db = actions.store.db;
  const exercises = await getExercisesByIds(
    db,
    day.exercises.map((e) => e.exerciseId),
  );
  const profile = await getProfile(db);
  const id = await startWorkout(actions, {
    name: `${program.name} · ${day.name}`,
    programDayId: day.id,
    planned: plannedFromProgramDay(day, exercises),
    bodyweightKg: profile?.currentWeightKg ?? null,
  });
  router.push(`/workout/${id}`);
}
