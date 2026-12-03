import { addDays, localDayBoundsUtc, toLocalDate } from '@volt/calculations';
import type { FoodEntryData } from '@volt/validation';
import type { ActionContext } from '../data/actions';
import type { SqlExecutor } from '../db/types';
import { getSetting, setSetting } from '../training/workout';
import { getRecovery, saveRecovery } from './recovery';

/**
 * Импорт данных Android Health Connect. Читаются только типы, которые пользователь выбрал
 * и разрешил. Дедупликация: шаги — агрегат Health Connect (он сам убирает пересечения
 * телефона и часов), сон — объединение пересекающихся сессий, вес и пульс — по id записи.
 * Источник (пакет приложения) сохраняется в dataSources. Ручные значения не перезаписываются.
 */
export const HEALTH_TYPES = [
  'steps',
  'sleep',
  'resting_heart_rate',
  'heart_rate',
  'weight',
  'body_fat',
  'hydration',
  'nutrition',
] as const;
export type HealthType = (typeof HEALTH_TYPES)[number];

export const HC_TYPES_KEY = 'health_connect_types';
export const HC_LAST_IMPORT_KEY = 'health_connect_last_import';
/** Отдельное согласие на передачу данных здоровья ИИ-тренеру (используется модулем ИИ). */
export const HC_AI_CONSENT_KEY = 'health_ai_consent';

export interface HealthReader {
  steps(startIso: string, endIso: string): Promise<{ count: number; origins: string[] }>;
  sleepSessions(
    startIso: string,
    endIso: string,
  ): Promise<{ id: string; startTime: string; endTime: string; origin: string | null }[]>;
  restingHeartRate(
    startIso: string,
    endIso: string,
  ): Promise<{ id: string; time: string; bpm: number; origin: string | null }[]>;
  weights(
    startIso: string,
    endIso: string,
  ): Promise<{ id: string; time: string; kg: number; origin: string | null }[]>;
  /** Замеры пульса (часы, браслет): все отсчёты за период. */
  heartRateSamples?(startIso: string, endIso: string): Promise<{ time: string; bpm: number }[]>;
  bodyFat?(
    startIso: string,
    endIso: string,
  ): Promise<{ id: string; time: string; percent: number; origin: string | null }[]>;
  hydration?(
    startIso: string,
    endIso: string,
  ): Promise<{ id: string; time: string; ml: number; origin: string | null }[]>;
  nutrition?(startIso: string, endIso: string): Promise<HealthMeal[]>;
}

/** Приём пищи, записанный в Health Connect другим приложением (порция целиком). */
export interface HealthMeal {
  id: string;
  time: string;
  name: string | null;
  /** 0 — неизвестно, 1 — завтрак, 2 — обед, 3 — ужин, 4 — перекус (константы Health Connect). */
  mealType: number;
  kcal: number | null;
  proteinG: number | null;
  fatG: number | null;
  carbsG: number | null;
  fiberG: number | null;
  sugarG: number | null;
  saturatedFatG: number | null;
  sodiumG: number | null;
  origin: string | null;
}

export async function getEnabledHealthTypes(db: SqlExecutor): Promise<HealthType[]> {
  const raw = await getSetting(db, HC_TYPES_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((t): t is HealthType =>
          (HEALTH_TYPES as readonly string[]).includes(String(t)),
        )
      : [];
  } catch {
    return [];
  }
}

export async function setEnabledHealthTypes(
  db: SqlExecutor,
  types: readonly HealthType[],
): Promise<void> {
  await setSetting(db, HC_TYPES_KEY, types.length ? JSON.stringify([...new Set(types)]) : null);
}

/** Суммарная длительность сна по объединению интервалов (пересечения не считаются дважды). */
export function mergedSleepMinutes(
  sessions: readonly { startTime: string; endTime: string }[],
): number {
  const iv = sessions
    .map((s) => [Date.parse(s.startTime), Date.parse(s.endTime)] as [number, number])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur: [number, number] | null = null;
  for (const [a, b] of iv) {
    if (!cur || a > cur[1]) {
      if (cur) total += cur[1] - cur[0];
      cur = [a, b];
    } else cur[1] = Math.max(cur[1], b);
  }
  if (cur) total += cur[1] - cur[0];
  return Math.round(total / 60000);
}

const source = (origin: string | null) => `health_connect${origin ? `:${origin}` : ''}`;

async function alreadyImported(db: SqlExecutor, type: string, id: string): Promise<boolean> {
  return !!(await db.first(
    'SELECT 1 FROM health_import_log WHERE record_type = ? AND record_id = ?',
    [type, id],
  ));
}

async function markImported(db: SqlExecutor, type: string, id: string, at: string): Promise<void> {
  await db.run(
    'INSERT OR IGNORE INTO health_import_log (record_type, record_id, imported_at) VALUES (?, ?, ?)',
    [type, id, at],
  );
}

export interface HealthImportResult {
  days: number;
  stepsDays: number;
  sleepDays: number;
  heartRateDays: number;
  weights: number;
  bodyFat: number;
  waterEntries: number;
  meals: number;
  /** Типы, которые не удалось прочитать (нет разрешения, сбой Health Connect). Остальные импортированы. */
  errors: { type: HealthType; message: string }[];
}

const MEAL_IDS = ['meal-breakfast', 'meal-lunch', 'meal-dinner', 'meal-snack'] as const;

/** Приём пищи по типу Health Connect, а если он неизвестен — по местному времени. */
export function mealTypeFor(mealType: number, localHour: number): (typeof MEAL_IDS)[number] {
  if (mealType >= 1 && mealType <= 4) return MEAL_IDS[mealType - 1]!;
  if (localHour >= 5 && localHour < 11) return 'meal-breakfast';
  if (localHour >= 11 && localHour < 16) return 'meal-lunch';
  if (localHour >= 16 && localHour < 22) return 'meal-dinner';
  return 'meal-snack';
}

/**
 * Оценка пульса покоя по отсчётам за день, если часы не пишут RestingHeartRate:
 * 10-й процентиль (нижние значения дня, обычно сон и покой). Нужно не меньше 30 отсчётов.
 */
export function estimateRestingHeartRate(samples: readonly { bpm: number }[]): number | null {
  const v = samples
    .map((s) => s.bpm)
    .filter((b) => b >= 25 && b <= 220)
    .sort((a, b) => a - b);
  if (v.length < 30) return null;
  return Math.round(v[Math.floor(v.length * 0.1)]!);
}

const errorText = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  return /SecurityException|permission/i.test(m) ? 'нет разрешения' : m.slice(0, 200);
};

/**
 * Импорт за последние `days` дней (включая сегодня). Повторный запуск безопасен:
 * значения дня пересчитываются, уже импортированные записи (вес, вода, еда) не дублируются.
 * Сбой чтения одного типа не останавливает остальные — он попадает в errors.
 */
export async function importHealthData(
  ctx: ActionContext,
  reader: HealthReader,
  types: readonly HealthType[],
  days: number,
  profileId: string | null,
): Promise<HealthImportResult> {
  const db = ctx.store.db;
  const today = toLocalDate(ctx.now(), ctx.timeZone);
  const res: HealthImportResult = {
    days,
    stepsDays: 0,
    sleepDays: 0,
    heartRateDays: 0,
    weights: 0,
    bodyFat: 0,
    waterEntries: 0,
    meals: 0,
    errors: [],
  };
  const nowIso = ctx.now().toISOString();
  const failed = new Set<HealthType>();
  const attempt = async <T>(type: HealthType, fn: () => Promise<T>): Promise<T | null> => {
    if (!types.includes(type) || failed.has(type)) return null;
    try {
      return await fn();
    } catch (e) {
      failed.add(type);
      res.errors.push({ type, message: errorText(e) });
      return null;
    }
  };
  const rangeStart = new Date(
    localDayBoundsUtc(addDays(today, -(days - 1)), ctx.timeZone).startMs,
  ).toISOString();

  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    const { startMs, endMs } = localDayBoundsUtc(date, ctx.timeZone);
    const start = new Date(startMs).toISOString();
    const end = new Date(endMs).toISOString();
    const existing = await getRecovery(db, date);
    const manual = existing?.dataSources.includes('manual') ?? false;
    const canSet = (v: number | null | undefined) => v === null || v === undefined || !manual;
    const patch: {
      sleepMinutes?: number;
      steps?: number;
      restingHeartRate?: number;
      dataSources: string[];
    } = {
      dataSources: [],
    };

    if (canSet(existing?.steps)) {
      const s = await attempt('steps', () => reader.steps(start, end));
      if (s && s.count > 0) {
        patch.steps = Math.min(200_000, Math.round(s.count));
        patch.dataSources.push(...(s.origins.length ? s.origins.map(source) : [source(null)]));
        res.stepsDays += 1;
      }
    }
    if (canSet(existing?.sleepMinutes)) {
      // Сон относится к дню пробуждения: сессии, закончившиеся в этот день.
      const all = await attempt('sleep', () =>
        reader.sleepSessions(new Date(startMs - 18 * 3600_000).toISOString(), end),
      );
      const sessions = (all ?? []).filter((s) => {
        const e = Date.parse(s.endTime);
        return e >= startMs && e < endMs;
      });
      const minutes = mergedSleepMinutes(sessions);
      if (minutes > 0) {
        patch.sleepMinutes = Math.min(1440, minutes);
        patch.dataSources.push(...new Set(sessions.map((s) => source(s.origin))));
        res.sleepDays += 1;
      }
    }
    if (canSet(existing?.restingHeartRate)) {
      const hr = (
        (await attempt('resting_heart_rate', () => reader.restingHeartRate(start, end))) ?? []
      )
        .slice()
        .sort((a, b) => a.time.localeCompare(b.time));
      const last = hr[hr.length - 1];
      if (last && last.bpm >= 25 && last.bpm <= 220) {
        patch.restingHeartRate = Math.round(last.bpm);
        patch.dataSources.push(source(last.origin));
        res.heartRateDays += 1;
      } else if (reader.heartRateSamples) {
        const read = reader.heartRateSamples.bind(reader);
        const samples = await attempt('heart_rate', () => read(start, end));
        const est = samples ? estimateRestingHeartRate(samples) : null;
        if (est !== null) {
          patch.restingHeartRate = est;
          patch.dataSources.push('health_connect:heart_rate_estimate');
          res.heartRateDays += 1;
        }
      }
    }
    if (patch.dataSources.length) await saveRecovery(ctx, date, patch);
  }

  const weights = await attempt('weight', () => reader.weights(rangeStart, nowIso));
  if (weights) {
    let latest: { time: string; kg: number } | null = null;
    for (const w of weights.slice().sort((a, b) => a.time.localeCompare(b.time))) {
      if (!(w.kg >= 25 && w.kg <= 350)) continue;
      if (await alreadyImported(db, 'weight', w.id)) continue;
      const id = ctx.newId();
      const kg = Math.round(w.kg * 10) / 10;
      await ctx.store.save('body_measurements', id, {
        localDate: toLocalDate(new Date(w.time), ctx.timeZone),
        measuredAt: new Date(w.time).toISOString(),
        note: w.origin ? `Health Connect: ${w.origin}` : 'Health Connect',
        source: 'health_connect',
        values: [{ metric: 'weight', side: 'none', value: kg, unit: 'kg', method: null }],
      });
      await markImported(db, 'weight', w.id, nowIso);
      latest = { time: w.time, kg };
      res.weights += 1;
    }
    if (latest && profileId) {
      const newer = await db.first<{ n: number }>(
        "SELECT count(*) AS n FROM body_measurements WHERE deleted_at IS NULL AND source <> 'health_connect' AND measured_at > ?",
        [new Date(latest.time).toISOString()],
      );
      if (!newer?.n) await ctx.store.patch('profiles', profileId, { currentWeightKg: latest.kg });
    }
  }

  if (reader.bodyFat) {
    const read = reader.bodyFat.bind(reader);
    for (const b of (await attempt('body_fat', () => read(rangeStart, nowIso))) ?? []) {
      if (!(b.percent > 2 && b.percent < 75)) continue;
      if (await alreadyImported(db, 'body_fat', b.id)) continue;
      await ctx.store.save('body_measurements', ctx.newId(), {
        localDate: toLocalDate(new Date(b.time), ctx.timeZone),
        measuredAt: new Date(b.time).toISOString(),
        note: b.origin ? `Health Connect: ${b.origin}` : 'Health Connect',
        source: 'health_connect',
        values: [
          {
            metric: 'body_fat_percent',
            side: 'none',
            value: Math.round(b.percent * 10) / 10,
            unit: 'percent',
            method: null,
          },
        ],
      });
      await markImported(db, 'body_fat', b.id, nowIso);
      res.bodyFat += 1;
    }
  }

  if (reader.hydration) {
    const read = reader.hydration.bind(reader);
    for (const h of (await attempt('hydration', () => read(rangeStart, nowIso))) ?? []) {
      const ml = Math.round(h.ml);
      if (ml < 1 || ml > 5000) continue;
      if (await alreadyImported(db, 'hydration', h.id)) continue;
      await ctx.store.save('water_entries', ctx.newId(), {
        localDate: toLocalDate(new Date(h.time), ctx.timeZone),
        amountMl: ml,
        consumedAt: new Date(h.time).toISOString(),
      });
      await markImported(db, 'hydration', h.id, nowIso);
      res.waterEntries += 1;
    }
  }

  if (reader.nutrition) {
    const read = reader.nutrition.bind(reader);
    const hourFmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: ctx.timeZone,
      hour: '2-digit',
      hourCycle: 'h23',
    });
    const g = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
    for (const m of (await attempt('nutrition', () => read(rangeStart, nowIso))) ?? []) {
      if (m.kcal === null && m.proteinG === null && m.fatG === null && m.carbsG === null) continue;
      if (await alreadyImported(db, 'nutrition', m.id)) continue;
      const at = new Date(m.time);
      await ctx.store.save('food_entries', ctx.newId(), {
        localDate: toLocalDate(at, ctx.timeZone),
        mealTypeId: mealTypeFor(m.mealType, Number(hourFmt.format(at))),
        productId: null,
        userProductId: null,
        recipeId: null,
        name: (m.name?.trim() || 'Приём пищи из Health Connect').slice(0, 160),
        amount: 1,
        unit: 'serving',
        calories: m.kcal === null ? null : Math.round(m.kcal),
        proteinG: g(m.proteinG),
        fatG: g(m.fatG),
        carbsG: g(m.carbsG),
        fiberG: g(m.fiberG),
        sugarG: g(m.sugarG),
        // Health Connect хранит натрий; соль = натрий × 2,5.
        saltG: m.sodiumG === null ? null : g(m.sodiumG * 2.5),
        saturatedFatG: g(m.saturatedFatG),
        source: 'user_input',
        isEstimate: false,
        eatenAt: at.toISOString(),
      } satisfies FoodEntryData);
      await markImported(db, 'nutrition', m.id, nowIso);
      res.meals += 1;
    }
  }

  await setSetting(db, HC_LAST_IMPORT_KEY, nowIso);
  return res;
}

/** Минимальный интервал автоматической синхронизации при открытии приложения. */
export const HC_AUTO_INTERVAL_MS = 15 * 60_000;

/**
 * Сколько дней перечитывать при автосинхронизации: с последнего импорта (минимум 2 дня —
 * часы досылают данные с задержкой), но не больше 30.
 */
export function autoSyncDays(lastIso: string | null, now: Date): number {
  if (!lastIso) return 30;
  const ms = now.getTime() - Date.parse(lastIso);
  if (!Number.isFinite(ms) || ms < 0) return 2;
  return Math.min(30, Math.max(2, Math.ceil(ms / 86_400_000) + 1));
}
