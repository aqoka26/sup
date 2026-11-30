import { addDays, isoWeekday } from '@volt/calculations';
import type { SqlExecutor } from '../db/types';
import { getActiveGoal, getDayNutrition } from '../data/queries';
import { getProgram } from '../training/catalog';
import { ACTIVE_PROGRAM_KEY, getSetting, nextDayOf } from '../training/workout';
import { getTrainingWeekdays } from './reminders';

/**
 * Данные для виджета рабочего стола. Виджет рисуется без доступа к базе (в фоне Android),
 * поэтому приложение сохраняет готовый снимок после каждого изменения и синхронизации.
 */
export interface WidgetSnapshot {
  /** Локальная дата, к которой относятся дневные значения. */
  date: string;
  /** Часовой пояс профиля: по нему виджет понимает, что наступил новый день. */
  timeZone: string;
  updatedAt: string;
  calories: { eaten: number; target: number | null };
  macros: {
    proteinG: { eaten: number; target: number | null };
    fatG: { eaten: number; target: number | null };
    carbsG: { eaten: number; target: number | null };
  };
  water: { ml: number; target: number | null };
  nextWorkout: { title: string; date: string; time: string | null } | null;
}

export async function buildWidgetSnapshot(
  db: SqlExecutor,
  today: string,
  now: Date,
  timeZone: string,
): Promise<WidgetSnapshot> {
  const [goal, eaten] = await Promise.all([getActiveGoal(db), getDayNutrition(db, today)]);
  const water = await db.first<{ ml: number | null }>(
    'SELECT sum(amount_ml) AS ml FROM water_entries WHERE deleted_at IS NULL AND local_date = ?',
    [today],
  );
  return {
    date: today,
    timeZone,
    updatedAt: now.toISOString(),
    calories: { eaten: Math.round(eaten.calories), target: goal?.calories ?? null },
    macros: {
      proteinG: { eaten: Math.round(eaten.proteinG), target: goal?.proteinG ?? null },
      fatG: { eaten: Math.round(eaten.fatG), target: goal?.fatG ?? null },
      carbsG: { eaten: Math.round(eaten.carbsG), target: goal?.carbsG ?? null },
    },
    water: { ml: water?.ml ?? 0, target: goal?.waterMl ?? null },
    nextWorkout: await nextWorkout(db, today),
  };
}

/**
 * Следующая тренировка: ближайшее невыполненное событие календаря, иначе — следующий
 * тренировочный день недели с названием дня активной программы.
 */
async function nextWorkout(db: SqlExecutor, today: string): Promise<WidgetSnapshot['nextWorkout']> {
  const doneToday = await db.first<{ n: number }>(
    `SELECT count(*) AS n FROM workout_sessions WHERE deleted_at IS NULL AND status = 'completed' AND local_date = ?`,
    [today],
  );
  const event = await db.first<{ title: string; local_date: string; local_time: string | null }>(
    `SELECT title, local_date, local_time FROM planned_events
     WHERE deleted_at IS NULL AND kind = 'workout' AND completed_at IS NULL AND local_date >= ?
       AND NOT (local_date = ? AND ? > 0)
     ORDER BY local_date, coalesce(local_time, '') LIMIT 1`,
    [today, today, doneToday?.n ?? 0],
  );
  if (event) return { title: event.title, date: event.local_date, time: event.local_time };
  const pid = await getSetting(db, ACTIVE_PROGRAM_KEY);
  const program = pid ? await getProgram(db, pid) : null;
  if (!program) return null;
  const day = await nextDayOf(db, program);
  const weekdays = await getTrainingWeekdays(db);
  for (let i = (doneToday?.n ?? 0) > 0 ? 1 : 0; i < 8; i++) {
    const d = addDays(today, i);
    if (weekdays.includes(isoWeekday(d)))
      return { title: day?.name ?? program.name, date: d, time: null };
  }
  return null;
}
