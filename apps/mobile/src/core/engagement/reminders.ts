import {
  addDays,
  defaultTrainingWeekdays,
  normalizeReminderSettings,
  planReminders,
  type IsoWeekday,
  type MealSlot,
  type PlannedNotification,
  type ReminderCategory,
  type ReminderContext,
  type ReminderSettings,
} from '@volt/calculations';
import type { SqlExecutor } from '../db/types';
import { getProgram } from '../training/catalog';
import { ACTIVE_PROGRAM_KEY, getSetting, nextDayOf, setSetting } from '../training/workout';
import { listEvents } from './planner';

export const REMINDER_SETTINGS_KEY = 'reminder_settings';
export const TRAINING_WEEKDAYS_KEY = 'training_weekdays';
/** На сколько дней вперёд планируются локальные уведомления (пересчёт при каждом открытии). */
export const REMINDER_HORIZON_DAYS = 7;
const PREFIX = 'rem:';
export const REST_TIMER_ID = 'rest-timer';
/** Зарегистрированный на сервере push-токен и отпечаток настроек, с которыми он отправлен. */
export const PUSH_REGISTRATION_KEY = 'push_registration';

/** Платформенная часть: локальные уведомления устройства. */
export interface NotificationScheduler {
  listScheduledIds(): Promise<string[]>;
  scheduleAt(
    id: string,
    category: ReminderCategory,
    title: string,
    body: string,
    atMs: number,
  ): Promise<void>;
  cancel(id: string): Promise<void>;
  presentNow(category: ReminderCategory, title: string, body: string): Promise<void>;
}

export async function getReminderSettings(db: SqlExecutor): Promise<ReminderSettings> {
  const raw = await getSetting(db, REMINDER_SETTINGS_KEY);
  let parsed: unknown = null;
  try {
    parsed = raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    parsed = null;
  }
  return normalizeReminderSettings(parsed);
}

export async function saveReminderSettings(db: SqlExecutor, s: ReminderSettings): Promise<void> {
  await setSetting(db, REMINDER_SETTINGS_KEY, JSON.stringify(normalizeReminderSettings(s)));
}

export async function getTrainingWeekdays(db: SqlExecutor): Promise<IsoWeekday[]> {
  const raw = await getSetting(db, TRAINING_WEEKDAYS_KEY);
  if (raw !== null) {
    try {
      const v = JSON.parse(raw) as unknown;
      if (Array.isArray(v))
        return [
          ...new Set(v.filter((x): x is IsoWeekday => Number.isInteger(x) && x >= 1 && x <= 7)),
        ].sort();
    } catch {
      // Битое значение — берём по умолчанию.
    }
  }
  const p = await db.first<{ n: number | null }>(
    'SELECT training_days_per_week AS n FROM profile LIMIT 1',
  );
  return defaultTrainingWeekdays(p?.n ?? null);
}

export async function setTrainingWeekdays(
  db: SqlExecutor,
  days: readonly IsoWeekday[],
): Promise<void> {
  await setSetting(db, TRAINING_WEEKDAYS_KEY, JSON.stringify([...new Set(days)].sort()));
}

export async function loadReminderContext(
  db: SqlExecutor,
  today: string,
  horizonDays = REMINDER_HORIZON_DAYS,
): Promise<ReminderContext> {
  const to = addDays(today, horizonDays);
  const events = await listEvents(db, addDays(today, -1), to);
  const done = await db.all<{ d: string }>(
    `SELECT DISTINCT local_date AS d FROM workout_sessions
     WHERE deleted_at IS NULL AND status = 'completed' AND local_date BETWEEN ? AND ?`,
    [today, to],
  );
  const water = await db.first<{ drunk: number | null; goal: number | null }>(
    `SELECT (SELECT sum(amount_ml) FROM water_entries WHERE deleted_at IS NULL AND local_date = ?) AS drunk,
            (SELECT water_ml FROM user_goals WHERE is_active = 1 AND deleted_at IS NULL
             ORDER BY updated_at DESC LIMIT 1) AS goal`,
    [today],
  );
  const meals = await db.all<{ meal_type_id: string | null }>(
    `SELECT DISTINCT meal_type_id FROM food_entries WHERE deleted_at IS NULL AND local_date = ?`,
    [today],
  );
  const slots = new Set(['breakfast', 'lunch', 'dinner']);
  return {
    waterTodayMl: water?.drunk ?? 0,
    waterGoalMl: water?.goal ?? null,
    mealsLoggedToday: meals
      .map((m) => m.meal_type_id?.replace(/^meal-/, '') ?? null)
      .filter((m): m is MealSlot => m !== null && slots.has(m)),
    nextWorkoutName: await nextProgramDayName(db),
    workoutWeekdays: await getTrainingWeekdays(db),
    workoutDoneDates: done.map((r) => r.d),
    waterGoalReachedToday:
      water?.goal != null && water.goal > 0 && (water.drunk ?? 0) >= water.goal,
    events: events.map((e) => ({
      id: e.id,
      kind: e.kind,
      title: e.title,
      localDate: e.localDate,
      localTime: e.localTime,
      remindBeforeMin: e.remindBeforeMin,
      done: e.completedAt !== null,
    })),
  };
}

const idOf = (n: PlannedNotification) => `${PREFIX}${n.key}@${n.fireAtMs}`;

/**
 * Приводит запланированные на устройстве напоминания к расчётному плану: снимает лишние,
 * добавляет недостающие. Таймер отдыха и другие уведомления не трогает.
 */
export async function rescheduleReminders(
  db: SqlExecutor,
  scheduler: NotificationScheduler,
  nowMs: number,
  timeZone: string,
  today: string,
): Promise<PlannedNotification[]> {
  const settings = await getReminderSettings(db);
  // Если устройство получает недельный отчёт по push, локальная копия не нужна.
  if (await getSetting(db, PUSH_REGISTRATION_KEY)) settings.enabled.weekly_report = false;
  const plan = planReminders(
    settings,
    await loadReminderContext(db, today),
    nowMs,
    timeZone,
    today,
    REMINDER_HORIZON_DAYS,
  );
  const wanted = new Map(plan.map((n) => [idOf(n), n]));
  const existing = (await scheduler.listScheduledIds()).filter((id) => id.startsWith(PREFIX));
  for (const id of existing) if (!wanted.has(id)) await scheduler.cancel(id);
  const have = new Set(existing);
  for (const [id, n] of wanted) {
    if (!have.has(id)) await scheduler.scheduleAt(id, n.category, n.title, n.body, n.fireAtMs);
  }
  return plan;
}

/** Уведомление об окончании отдыха (заменяет предыдущее). */
export async function scheduleRestEnd(
  db: SqlExecutor,
  scheduler: NotificationScheduler,
  endsAtMs: number | null,
): Promise<void> {
  await scheduler.cancel(REST_TIMER_ID);
  if (endsAtMs === null) return;
  const s = await getReminderSettings(db);
  if (!s.enabled.rest_timer) return;
  await scheduler.scheduleAt(
    REST_TIMER_ID,
    'rest_timer',
    'Отдых окончен',
    'Можно начинать следующий подход',
    endsAtMs,
  );
}

/** Название следующего дня активной программы — для текста напоминания о тренировке. */
async function nextProgramDayName(db: SqlExecutor): Promise<string | null> {
  const pid = await getSetting(db, ACTIVE_PROGRAM_KEY);
  const program = pid ? await getProgram(db, pid) : null;
  if (!program) return null;
  return (await nextDayOf(db, program))?.name ?? null;
}
