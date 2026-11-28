import { addDays, localDayBoundsUtc, toLocalDate } from '@volt/calculations';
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
export const HEALTH_TYPES = ['steps', 'sleep', 'resting_heart_rate', 'weight'] as const;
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
}

/**
 * Импорт за последние `days` дней (включая сегодня). Повторный запуск безопасен:
 * значения дня пересчитываются, уже импортированные взвешивания не дублируются.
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
  };
  const nowIso = ctx.now().toISOString();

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

    if (types.includes('steps') && canSet(existing?.steps)) {
      const s = await reader.steps(start, end);
      if (s.count > 0) {
        patch.steps = Math.min(200_000, Math.round(s.count));
        patch.dataSources.push(...(s.origins.length ? s.origins.map(source) : [source(null)]));
        res.stepsDays += 1;
      }
    }
    if (types.includes('sleep') && canSet(existing?.sleepMinutes)) {
      // Сон относится к дню пробуждения: сессии, закончившиеся в этот день.
      const sessions = (
        await reader.sleepSessions(new Date(startMs - 18 * 3600_000).toISOString(), end)
      ).filter((s) => {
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
    if (types.includes('resting_heart_rate') && canSet(existing?.restingHeartRate)) {
      const hr = (await reader.restingHeartRate(start, end)).sort((a, b) =>
        a.time.localeCompare(b.time),
      );
      const last = hr[hr.length - 1];
      if (last && last.bpm >= 25 && last.bpm <= 220) {
        patch.restingHeartRate = Math.round(last.bpm);
        patch.dataSources.push(source(last.origin));
        res.heartRateDays += 1;
      }
    }
    if (patch.dataSources.length) await saveRecovery(ctx, date, patch);
  }

  if (types.includes('weight')) {
    const from = new Date(
      localDayBoundsUtc(addDays(today, -(days - 1)), ctx.timeZone).startMs,
    ).toISOString();
    const weights = await reader.weights(from, nowIso);
    let latest: { time: string; kg: number } | null = null;
    for (const w of weights.sort((a, b) => a.time.localeCompare(b.time))) {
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
  await setSetting(db, HC_LAST_IMPORT_KEY, nowIso);
  return res;
}
