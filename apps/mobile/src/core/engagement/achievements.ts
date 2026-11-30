import {
  dayStreak,
  evaluateAchievements,
  exerciseRecords,
  isWithinQuietHours,
  measurementSeries,
  targetWeightReached,
  trainedExercises,
  weeklyStreak,
  type AchievementProgress,
  type AchievementStats,
} from '@volt/calculations';
import type { SqlExecutor } from '../db/types';
import { loadStrengthSets } from '../progress/analytics';
import { listMeasurementsSince } from '../progress/measurements';
import { getReminderSettings, getTrainingWeekdays, type NotificationScheduler } from './reminders';

/** Упражнение «освоено», если выполнено хотя бы в стольких тренировках. */
export const MASTERY_SESSIONS = 5;

const count = async (db: SqlExecutor, sql: string): Promise<number> =>
  (await db.first<{ n: number }>(sql))?.n ?? 0;

/**
 * Личные рекорды: сколько раз лучший результат дня (фактический или оценочный 1ПМ)
 * превзошёл все прошлые результаты в упражнении. Первая тренировка рекордом не считается.
 */
export function countPersonalRecords(sets: Parameters<typeof exerciseRecords>[1]): number {
  let n = 0;
  for (const id of trainedExercises(sets)) {
    let best: number | null = null;
    for (const p of exerciseRecords(id, sets).e1rmByDay) {
      if (best !== null && p.value > best) n += 1;
      best = best === null ? p.value : Math.max(best, p.value);
    }
  }
  return n;
}

export async function loadAchievementStats(
  db: SqlExecutor,
  today: string,
): Promise<AchievementStats> {
  const workoutDates = (
    await db.all<{ d: string }>(
      `SELECT local_date AS d FROM workout_sessions WHERE deleted_at IS NULL AND status = 'completed'`,
    )
  ).map((r) => r.d);
  const waterDates = (
    await db.all<{ d: string }>(
      'SELECT DISTINCT local_date AS d FROM water_entries WHERE deleted_at IS NULL',
    )
  ).map((r) => r.d);
  const perWeek = (await getTrainingWeekdays(db)).length;
  const mastered = await count(
    db,
    `SELECT count(*) AS n FROM (
       SELECT e.exercise_id FROM workout_session_exercises e
       JOIN workout_sessions w ON w.id = e.session_id
       WHERE e.deleted_at IS NULL AND w.deleted_at IS NULL AND w.status = 'completed'
         AND e.exercise_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM workout_sets s WHERE s.session_exercise_id = e.id
                     AND s.deleted_at IS NULL AND s.completed = 1)
       GROUP BY e.exercise_id HAVING count(DISTINCT w.id) >= ${MASTERY_SESSIONS})`,
  );
  const weights = measurementSeries(await listMeasurementsSince(db, null), 'weight');
  const profile = await db.first<{ target: number | null; current: number | null }>(
    'SELECT target_weight_kg AS target, current_weight_kg AS current FROM profile LIMIT 1',
  );
  return {
    completedWorkouts: workoutDates.length,
    bestWeeklyStreak: weeklyStreak(workoutDates, perWeek, today).best,
    completedProgramDays: await count(
      db,
      `SELECT count(*) AS n FROM workout_sessions
       WHERE deleted_at IS NULL AND status = 'completed' AND program_day_id IS NOT NULL`,
    ),
    personalRecords: countPersonalRecords(await loadStrengthSets(db, null)),
    foodLoggedDays: await count(
      db,
      'SELECT count(DISTINCT local_date) AS n FROM food_entries WHERE deleted_at IS NULL',
    ),
    bestWaterStreak: dayStreak(waterDates, today).best,
    recoveryDays: await count(
      db,
      `SELECT count(DISTINCT local_date) AS n FROM recovery_entries WHERE deleted_at IS NULL
       AND (sleep_minutes IS NOT NULL OR sleep_quality IS NOT NULL OR fatigue IS NOT NULL
            OR stress IS NOT NULL OR soreness IS NOT NULL OR readiness IS NOT NULL)`,
    ),
    measurements: await count(
      db,
      'SELECT count(*) AS n FROM body_measurements WHERE deleted_at IS NULL',
    ),
    masteredExercises: mastered,
    targetWeightReached: targetWeightReached(
      weights[0]?.value ?? profile?.current ?? null,
      weights.at(-1)?.value ?? null,
      profile?.target ?? null,
    ),
  };
}

export interface AchievementsView {
  stats: AchievementStats;
  items: (AchievementProgress & { unlockedAt: string | null })[];
}

export async function loadAchievements(db: SqlExecutor, today: string): Promise<AchievementsView> {
  const stats = await loadAchievementStats(db, today);
  const log = new Map(
    (
      await db.all<{ achievement_id: string; unlocked_at: string }>(
        'SELECT achievement_id, unlocked_at FROM achievement_log',
      )
    ).map((r) => [r.achievement_id, r.unlocked_at]),
  );
  return {
    stats,
    items: evaluateAchievements(stats).map((a) => ({
      ...a,
      unlockedAt: a.unlocked ? (log.get(a.def.id) ?? null) : null,
    })),
  };
}

/**
 * Отмечает новые открытые достижения и отправляет одно позитивное уведомление
 * (если категория включена и сейчас не тихие часы). Возвращает id новых достижений.
 */
export async function recordNewAchievements(
  db: SqlExecutor,
  today: string,
  now: Date,
  localTime: string,
  scheduler: NotificationScheduler | null,
): Promise<string[]> {
  const { items } = await loadAchievements(db, today);
  const fresh = items.filter((a) => a.unlocked && a.unlockedAt === null);
  if (!fresh.length) return [];
  const known = await count(db, 'SELECT count(*) AS n FROM achievement_log');
  for (const a of fresh) {
    await db.run(
      'INSERT INTO achievement_log (achievement_id, unlocked_at) VALUES (?, ?) ON CONFLICT DO NOTHING',
      [a.def.id, now.toISOString()],
    );
  }
  // Первый запуск после обновления: уже заработанное не превращаем в поток уведомлений.
  if (known === 0 && fresh.length > 1) return fresh.map((a) => a.def.id);
  const s = await getReminderSettings(db);
  const quiet = s.quietHours && isWithinQuietHours(localTime, s.quietHours.start, s.quietHours.end);
  if (scheduler && s.enabled.achievements && !quiet) {
    const title = fresh.length === 1 ? `Достижение: ${fresh[0]!.def.title}` : 'Новые достижения';
    await scheduler.presentNow('achievements', title, 'Загляни в коллекцию наград');
  }
  return fresh.map((a) => a.def.id);
}
