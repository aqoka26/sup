import { addDays, isWithinQuietHours, timeZoneOffsetMinutes } from './time';

/**
 * Планирование локальных напоминаний. Чистая функция: по настройкам, контексту и текущему
 * моменту возвращает список уведомлений на ближайшие дни с UTC-моментами срабатывания,
 * рассчитанными в часовом поясе пользователя (с учётом перехода на летнее время).
 *
 * Тексты нейтральные: без веса, калорий и других чувствительных данных на экране блокировки.
 */

/** Совпадает с категориями notification_preferences на сервере. */
export const REMINDER_CATEGORIES = [
  'workout',
  'water',
  'measurements',
  'rest_timer',
  'meals',
  'weekly_report',
  'custom',
  'achievements',
] as const;
export type ReminderCategory = (typeof REMINDER_CATEGORIES)[number];

/** День недели ISO: 1 — понедельник … 7 — воскресенье. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface ReminderSettings {
  enabled: Record<ReminderCategory, boolean>;
  /** Тихие часы: в этот интервал уведомления не планируются (кроме окончания отдыха). */
  quietHours: { start: string; end: string } | null;
  /** Не больше стольких напоминаний в день (окончание отдыха не считается). */
  maxPerDay: number;
  /** Показывать названия своих событий в тексте уведомления. По умолчанию — нет. */
  showEventTitles: boolean;
  workout: { time: string };
  water: { from: string; to: string; intervalMinutes: number };
  measurements: { weekday: IsoWeekday; time: string };
  weeklyReport: { weekday: IsoWeekday; time: string };
  /** За сколько минут напоминать о запланированном приёме пищи или тренировке со временем. */
  leadMinutes: number;
  /** Время ежедневных напоминаний записать приём пищи (категория meals). */
  mealTimes: Record<MealSlot, string>;
}

export const MEAL_SLOTS = ['breakfast', 'lunch', 'dinner'] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: {
    workout: true,
    water: false,
    measurements: true,
    rest_timer: true,
    meals: false,
    weekly_report: true,
    custom: true,
    achievements: true,
  },
  quietHours: { start: '22:00', end: '08:00' },
  maxPerDay: 6,
  showEventTitles: false,
  workout: { time: '18:00' },
  water: { from: '10:00', to: '20:00', intervalMinutes: 120 },
  measurements: { weekday: 1, time: '08:30' },
  weeklyReport: { weekday: 7, time: '19:00' },
  leadMinutes: 15,
  mealTimes: { breakfast: '09:00', lunch: '13:30', dinner: '19:30' },
};

export const WATER_INTERVALS_MIN = [60, 90, 120, 180, 240] as const;

export type PlannedEventKind = 'workout' | 'meal' | 'measurement' | 'sleep' | 'recovery' | 'custom';

export interface ReminderEvent {
  id: string;
  kind: PlannedEventKind;
  title: string;
  localDate: string;
  /** HH:MM; без времени событие не напоминает (кроме тренировки — время по умолчанию). */
  localTime: string | null;
  /** Минут до события; null — без напоминания. */
  remindBeforeMin: number | null;
  done: boolean;
}

export interface ReminderContext {
  /** Дни недели тренировок по программе (ISO). */
  workoutWeekdays: readonly IsoWeekday[];
  /** Даты с уже завершённой тренировкой — в этот день о тренировке не напоминаем. */
  workoutDoneDates: readonly string[];
  /** Сегодня цель по воде уже выполнена. */
  waterGoalReachedToday: boolean;
  events: readonly ReminderEvent[];
  /** Выпито сегодня и цель, мл — для текста напоминаний о воде на сегодня. */
  waterTodayMl?: number | null;
  waterGoalMl?: number | null;
  /** Приёмы пищи, уже записанные сегодня: о них сегодня не напоминаем. */
  mealsLoggedToday?: readonly MealSlot[];
  /** Название следующей тренировки по программе, если известно. */
  nextWorkoutName?: string | null;
}

const MEAL_TEXT: Record<MealSlot, { title: string; body: string }> = {
  breakfast: { title: 'Завтрак', body: 'Запиши завтрак, пока помнишь, что ел' },
  lunch: { title: 'Обед', body: 'Не забудь записать обед' },
  dinner: { title: 'Ужин', body: 'Запиши ужин, чтобы день был полным' },
};

/** «1,2 л» или «400 мл». */
function formatMl(ml: number): string {
  return ml >= 1000
    ? `${(Math.round(ml / 100) / 10).toString().replace('.', ',')} л`
    : `${Math.round(ml / 50) * 50} мл`;
}

function waterBody(drunk: number | null | undefined, goal: number | null | undefined): string {
  if (goal == null || goal <= 0) return 'Не забудь попить воды';
  const left = goal - (drunk ?? 0);
  if (left <= 0) return 'Цель по воде выполнена';
  return `До цели ещё ${formatMl(left)} — стакан сейчас будет кстати`;
}

export interface PlannedNotification {
  /** Стабильный ключ: одинаковые входные данные дают одинаковые ключи. */
  key: string;
  category: ReminderCategory;
  title: string;
  body: string;
  fireAtMs: number;
  localDate: string;
  localTime: string;
}

const PRIORITY: Record<ReminderCategory, number> = {
  rest_timer: 0,
  custom: 1,
  workout: 2,
  meals: 3,
  measurements: 4,
  weekly_report: 5,
  achievements: 6,
  water: 7,
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidTime(v: string): boolean {
  return TIME_RE.test(v);
}

export const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

export const fromMinutes = (min: number): string => {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** ISO-день недели локальной даты. */
export function isoWeekday(localDate: string): IsoWeekday {
  const [y, m, d] = localDate.split('-').map(Number) as [number, number, number];
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return (dow === 0 ? 7 : dow) as IsoWeekday;
}

/** Локальные дата и время в часовом поясе → UTC, мс (две итерации — корректно около DST). */
export function zonedTimeToUtcMs(localDate: string, localTime: string, timeZone: string): number {
  const [y, mo, d] = localDate.split('-').map(Number) as [number, number, number];
  const [h, mi] = localTime.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let ts = guess - timeZoneOffsetMinutes(guess, timeZone) * 60000;
  ts = guess - timeZoneOffsetMinutes(ts, timeZone) * 60000;
  return ts;
}

/** Смещает дату/время на `deltaMin` минут, перенося дату при переходе через полночь. */
function shift(localDate: string, localTime: string, deltaMin: number) {
  const total = toMinutes(localTime) + deltaMin;
  const days = Math.floor(total / 1440);
  return { localDate: addDays(localDate, days), localTime: fromMinutes(total) };
}

const EVENT_TEXT: Record<
  PlannedEventKind,
  { category: ReminderCategory; title: string; body: string }
> = {
  workout: { category: 'workout', title: 'Тренировка по плану', body: 'Открой план на сегодня' },
  meal: { category: 'meals', title: 'Запланированный приём пищи', body: 'Загляни в дневник' },
  measurement: {
    category: 'measurements',
    title: 'Время замера',
    body: 'Отметь замеры в приложении',
  },
  sleep: { category: 'custom', title: 'Пора готовиться ко сну', body: 'Событие из календаря' },
  recovery: { category: 'custom', title: 'Восстановление', body: 'Событие из календаря' },
  custom: { category: 'custom', title: 'Напоминание', body: 'Событие из календаря' },
};

export function planReminders(
  settings: ReminderSettings,
  ctx: ReminderContext,
  nowMs: number,
  timeZone: string,
  today: string,
  horizonDays = 7,
): PlannedNotification[] {
  const out: PlannedNotification[] = [];
  const on = settings.enabled;
  const doneDates = new Set(ctx.workoutDoneDates);
  const add = (
    key: string,
    category: ReminderCategory,
    localDate: string,
    localTime: string,
    title: string,
    body: string,
  ) => {
    if (!on[category] || !isValidTime(localTime)) return;
    out.push({
      key,
      category,
      title,
      body,
      localDate,
      localTime,
      fireAtMs: zonedTimeToUtcMs(localDate, localTime, timeZone),
    });
  };

  const lastDay = addDays(today, horizonDays - 1);
  const workoutEventDates = new Set<string>();

  for (const e of ctx.events) {
    if (e.done || e.localDate < today || e.localDate > lastDay) continue;
    if (e.kind === 'workout') workoutEventDates.add(e.localDate);
    const text = EVENT_TEXT[e.kind];
    if (e.kind === 'workout' && doneDates.has(e.localDate)) continue;
    const time = e.localTime ?? (e.kind === 'workout' ? settings.workout.time : null);
    if (time === null) continue;
    const lead =
      e.remindBeforeMin ??
      (e.kind === 'workout' || e.kind === 'meal' ? settings.leadMinutes : null);
    if (lead === null) continue;
    const at = shift(e.localDate, time, -lead);
    const title = settings.showEventTitles && e.title.trim() ? e.title.trim() : text.title;
    add(`event:${e.id}`, text.category, at.localDate, at.localTime, title, text.body);
  }

  for (let i = 0; i < horizonDays; i++) {
    const day = addDays(today, i);
    const wd = isoWeekday(day);
    if (ctx.workoutWeekdays.includes(wd) && !workoutEventDates.has(day) && !doneDates.has(day)) {
      const name = ctx.nextWorkoutName?.trim();
      add(
        `workout:${day}`,
        'workout',
        day,
        settings.workout.time,
        'Сегодня тренировочный день',
        name ? `По программе: ${name}` : 'Открой план, когда будешь готов',
      );
    }
    if (!(i === 0 && ctx.waterGoalReachedToday)) {
      const step = Math.max(30, settings.water.intervalMinutes);
      // Текст с остатком — только для сегодняшних напоминаний: план пересчитывается
      // при каждом открытии приложения и после синхронизации.
      const body =
        i === 0 ? waterBody(ctx.waterTodayMl, ctx.waterGoalMl) : 'Не забудь попить воды';
      for (let m = toMinutes(settings.water.from); m <= toMinutes(settings.water.to); m += step) {
        add(`water:${day}:${fromMinutes(m)}`, 'water', day, fromMinutes(m), 'Вода', body);
      }
    }
    const logged = new Set(i === 0 ? (ctx.mealsLoggedToday ?? []) : []);
    for (const slot of MEAL_SLOTS) {
      if (logged.has(slot)) continue;
      const text = MEAL_TEXT[slot];
      add(`meal:${day}:${slot}`, 'meals', day, settings.mealTimes[slot], text.title, text.body);
    }
    if (wd === settings.measurements.weekday) {
      add(
        `measure:${day}`,
        'measurements',
        day,
        settings.measurements.time,
        'Еженедельный замер',
        'Отметь замеры, когда будет удобно',
      );
    }
    if (wd === settings.weeklyReport.weekday) {
      add(
        `report:${day}`,
        'weekly_report',
        day,
        settings.weeklyReport.time,
        'Итоги недели',
        'Посмотри, как прошла неделя',
      );
    }
  }

  const quiet = settings.quietHours;
  const kept = out.filter(
    (n) =>
      n.fireAtMs > nowMs && !(quiet && isWithinQuietHours(n.localTime, quiet.start, quiet.end)),
  );

  // Ограничение частоты: в день остаются самые важные.
  const byDay = new Map<string, PlannedNotification[]>();
  for (const n of kept) {
    const list = byDay.get(n.localDate) ?? [];
    list.push(n);
    byDay.set(n.localDate, list);
  }
  const limited: PlannedNotification[] = [];
  const cap = Math.max(1, Math.floor(settings.maxPerDay));
  for (const list of byDay.values()) {
    list.sort((a, b) => PRIORITY[a.category] - PRIORITY[b.category] || a.fireAtMs - b.fireAtMs);
    limited.push(...list.slice(0, cap));
  }
  const unique = new Map(limited.map((n) => [n.key, n]));
  return [...unique.values()].sort((a, b) => a.fireAtMs - b.fireAtMs || a.key.localeCompare(b.key));
}

/** Разбор настроек из хранилища: неизвестные и битые поля заменяются значениями по умолчанию. */
export function normalizeReminderSettings(raw: unknown): ReminderSettings {
  const d = DEFAULT_REMINDER_SETTINGS;
  if (typeof raw !== 'object' || raw === null) raw = {};
  const r = raw as Partial<Record<keyof ReminderSettings, unknown>>;
  const time = (v: unknown, def: string) => (typeof v === 'string' && isValidTime(v) ? v : def);
  const weekday = (v: unknown, def: IsoWeekday): IsoWeekday =>
    typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 7 ? (v as IsoWeekday) : def;
  const obj = (v: unknown): Record<string, unknown> =>
    typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  const en = obj(r.enabled);
  const enabled = Object.fromEntries(
    REMINDER_CATEGORIES.map((c) => [c, typeof en[c] === 'boolean' ? en[c] : d.enabled[c]]),
  ) as Record<ReminderCategory, boolean>;
  const q = r.quietHours === null ? null : obj(r.quietHours);
  const water = obj(r.water);
  const interval = Number(water.intervalMinutes);
  const meas = obj(r.measurements);
  const rep = obj(r.weeklyReport);
  const max = Number(r.maxPerDay);
  const lead = Number(r.leadMinutes);
  return {
    enabled,
    quietHours:
      q === null
        ? null
        : { start: time(q.start, d.quietHours!.start), end: time(q.end, d.quietHours!.end) },
    maxPerDay: Number.isInteger(max) && max >= 1 && max <= 20 ? max : d.maxPerDay,
    showEventTitles: typeof r.showEventTitles === 'boolean' ? r.showEventTitles : d.showEventTitles,
    workout: { time: time(obj(r.workout).time, d.workout.time) },
    water: {
      from: time(water.from, d.water.from),
      to: time(water.to, d.water.to),
      intervalMinutes: (WATER_INTERVALS_MIN as readonly number[]).includes(interval)
        ? interval
        : d.water.intervalMinutes,
    },
    measurements: {
      weekday: weekday(meas.weekday, d.measurements.weekday),
      time: time(meas.time, d.measurements.time),
    },
    weeklyReport: {
      weekday: weekday(rep.weekday, d.weeklyReport.weekday),
      time: time(rep.time, d.weeklyReport.time),
    },
    leadMinutes: Number.isInteger(lead) && lead >= 0 && lead <= 240 ? lead : d.leadMinutes,
    mealTimes: {
      breakfast: time(obj(r.mealTimes).breakfast, d.mealTimes.breakfast),
      lunch: time(obj(r.mealTimes).lunch, d.mealTimes.lunch),
      dinner: time(obj(r.mealTimes).dinner, d.mealTimes.dinner),
    },
  };
}

/** Дни тренировок по умолчанию для N тренировок в неделю (с отдыхом между ними). */
export function defaultTrainingWeekdays(perWeek: number | null): IsoWeekday[] {
  const table: Record<number, IsoWeekday[]> = {
    1: [3],
    2: [2, 5],
    3: [1, 3, 5],
    4: [1, 2, 4, 5],
    5: [1, 2, 3, 5, 6],
    6: [1, 2, 3, 4, 5, 6],
    7: [1, 2, 3, 4, 5, 6, 7],
  };
  const n = perWeek === null ? 3 : Math.min(7, Math.max(1, Math.round(perWeek)));
  return table[n]!;
}
