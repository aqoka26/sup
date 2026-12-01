import type { PromptOverrides } from './prompt-store';
import { addDays } from '@volt/calculations';
import { contextBlock, PROGRESS_ANALYZER } from '@volt/prompts';
import { progressReportSchema, type ProgressReport } from '@volt/validation';
import { ApiError } from '../errors';
import type { CoachContext } from './context';
import type { GeminiClient, UsageMetadata } from './gemini';
import { generateStructured } from './structured';

/**
 * Агрегаты за период считает сервер (детерминированно), модель только описывает их.
 * Отсутствующие данные — null, а не ноль.
 */
export interface ProgressData {
  period: { from: string; to: string; days: number };
  weight: {
    measurements: number;
    first: number | null;
    last: number | null;
    change: number | null;
    /** Наклон линейной регрессии, кг в неделю; null, если замеров меньше трёх. */
    perWeek: number | null;
  };
  waist: { first: number | null; last: number | null; change: number | null };
  training: {
    workouts: number;
    workingSets: number;
    tonnageKg: number;
    personalRecords: number;
    avgDifficulty: number | null;
    /** Тоннаж первой и второй половины периода — для тренда нагрузки. */
    tonnageFirstHalf: number;
    tonnageSecondHalf: number;
  };
  nutrition: {
    daysLogged: number;
    avgCalories: number | null;
    avgProteinG: number | null;
    targetCalories: number | null;
    targetProteinG: number | null;
  };
  recovery: {
    nightsLogged: number;
    avgSleepMinutes: number | null;
    avgReadiness: number | null;
  } | null;
}

const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

/** Линейный тренд по датам (МНК): изменение в неделю. */
export function weeklySlope(points: { date: string; value: number }[]): number | null {
  if (points.length < 3) return null;
  const t0 = Date.parse(points[0]!.date);
  const xs = points.map((p) => (Date.parse(p.date) - t0) / 86_400_000);
  const ys = points.map((p) => p.value);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i]! - mx) * (ys[i]! - my);
    den += (xs[i]! - mx) ** 2;
  }
  return den === 0 ? null : round((num / den) * 7, 2);
}

/** Сколько данных достаточно для выводов: ниже порога модель обязана сказать «предварительно». */
export function sufficiency(d: ProgressData): ProgressReport['dataSufficiency'] {
  const need = Math.max(2, Math.round(d.period.days / 7));
  const signals = [
    d.weight.measurements >= Math.min(3, need + 1),
    d.training.workouts >= need,
    d.nutrition.daysLogged >= Math.ceil(d.period.days / 3),
  ].filter(Boolean).length;
  return signals >= 2 ? 'sufficient' : signals === 1 ? 'limited' : 'insufficient';
}

const toKg = (v: number, unit: string) => (unit === 'lb' ? v * 0.45359237 : v);
const toCm = (v: number, unit: string) => (unit === 'in' ? v * 2.54 : v);

export async function buildProgressData(
  db: D1Database,
  userId: string,
  today: string,
  days: number,
  ctx: Pick<CoachContext, 'target_macros'>,
  withRecovery: boolean,
): Promise<ProgressData> {
  const from = addDays(today, -(days - 1));
  const mid = addDays(from, Math.floor(days / 2));
  const metric = (m: string) =>
    db
      .prepare(
        `SELECT bm.local_date AS date, v.value, v.unit FROM body_measurements bm
         JOIN body_measurement_values v ON v.measurement_id = bm.id
         WHERE bm.user_id = ? AND bm.deleted_at IS NULL AND v.metric = ? AND v.side = 'none'
           AND bm.local_date BETWEEN ? AND ? ORDER BY bm.measured_at`,
      )
      .bind(userId, m, from, today)
      .all<{ date: string; value: number; unit: string }>();
  const [weights, waists, training, prs, food, sleep, readiness] = await Promise.all([
    metric('weight'),
    metric('waist'),
    db
      .prepare(
        `SELECT s.id, s.local_date AS date, s.perceived_difficulty AS difficulty,
           (SELECT count(*) FROM workout_session_exercises e JOIN workout_sets ws ON ws.session_exercise_id = e.id
            WHERE e.session_id = s.id AND ws.completed = 1 AND ws.deleted_at IS NULL AND ws.set_type <> 'warmup') AS sets,
           (SELECT coalesce(sum(ws.weight_kg * ws.reps), 0) FROM workout_session_exercises e
            JOIN workout_sets ws ON ws.session_exercise_id = e.id
            WHERE e.session_id = s.id AND ws.completed = 1 AND ws.deleted_at IS NULL AND ws.set_type <> 'warmup'
              AND ws.weight_kg IS NOT NULL AND ws.reps IS NOT NULL) AS tonnage
         FROM workout_sessions s WHERE s.user_id = ? AND s.status = 'completed' AND s.deleted_at IS NULL
           AND s.local_date BETWEEN ? AND ?`,
      )
      .bind(userId, from, today)
      .all<{
        id: string;
        date: string;
        difficulty: number | null;
        sets: number;
        tonnage: number;
      }>(),
    db
      .prepare(
        `SELECT count(*) AS n FROM personal_records WHERE user_id = ? AND achieved_at >= ? AND record_type <> 'estimated_1rm'`,
      )
      .bind(userId, `${from}T00:00:00`)
      .first<{ n: number }>(),
    db
      .prepare(
        `SELECT local_date AS date, sum(calories) AS kcal, sum(protein_g) AS protein
         FROM food_entries WHERE user_id = ? AND deleted_at IS NULL AND local_date BETWEEN ? AND ?
         GROUP BY local_date`,
      )
      .bind(userId, from, today)
      .all<{ date: string; kcal: number | null; protein: number | null }>(),
    withRecovery
      ? db
          .prepare(
            `SELECT local_date AS date, sum((julianday(end_at) - julianday(start_at)) * 1440) AS minutes
             FROM sleep_entries WHERE user_id = ? AND deleted_at IS NULL AND local_date BETWEEN ? AND ?
             GROUP BY local_date`,
          )
          .bind(userId, from, today)
          .all<{ date: string; minutes: number }>()
      : null,
    withRecovery
      ? db
          .prepare(
            `SELECT avg(readiness) AS r FROM recovery_entries
             WHERE user_id = ? AND deleted_at IS NULL AND readiness IS NOT NULL AND local_date BETWEEN ? AND ?`,
          )
          .bind(userId, from, today)
          .first<{ r: number | null }>()
      : null,
  ]);

  const w = weights.results.map((r) => ({ date: r.date, value: toKg(r.value, r.unit) }));
  const waist = waists.results.map((r) => toCm(r.value, r.unit));
  const sessions = training.results;
  const diffs = sessions.map((s) => s.difficulty).filter((x): x is number => x !== null);
  const foodDays = food.results.filter((r) => r.kcal !== null && r.kcal > 0);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const avgKcal = avg(foodDays.map((r) => r.kcal!));
  const avgProtein = avg(foodDays.map((r) => r.protein ?? 0));
  const t = ctx.target_macros;
  const sleepMins = sleep?.results.map((r) => r.minutes) ?? [];
  const first = w[0]?.value ?? null;
  const last = w.at(-1)?.value ?? null;
  return {
    period: { from, to: today, days },
    weight: {
      measurements: w.length,
      first: first === null ? null : round(first),
      last: last === null ? null : round(last),
      change: first !== null && last !== null && w.length > 1 ? round(last - first) : null,
      perWeek: weeklySlope(w),
    },
    waist: {
      first: waist[0] !== undefined ? round(waist[0]) : null,
      last: waist.length ? round(waist.at(-1)!) : null,
      change: waist.length > 1 ? round(waist.at(-1)! - waist[0]!) : null,
    },
    training: {
      workouts: sessions.length,
      workingSets: sessions.reduce((a, s) => a + s.sets, 0),
      tonnageKg: Math.round(sessions.reduce((a, s) => a + s.tonnage, 0)),
      personalRecords: prs?.n ?? 0,
      avgDifficulty: diffs.length ? round(avg(diffs)!) : null,
      tonnageFirstHalf: Math.round(
        sessions.filter((s) => s.date < mid).reduce((a, s) => a + s.tonnage, 0),
      ),
      tonnageSecondHalf: Math.round(
        sessions.filter((s) => s.date >= mid).reduce((a, s) => a + s.tonnage, 0),
      ),
    },
    nutrition: {
      daysLogged: foodDays.length,
      avgCalories: avgKcal === null ? null : Math.round(avgKcal),
      avgProteinG: avgProtein === null ? null : Math.round(avgProtein),
      targetCalories: t?.calories ?? null,
      targetProteinG: t?.protein_g ?? null,
    },
    recovery: withRecovery
      ? {
          nightsLogged: sleepMins.length,
          avgSleepMinutes: sleepMins.length ? Math.round(avg(sleepMins)!) : null,
          avgReadiness:
            readiness?.r !== null && readiness?.r !== undefined ? round(readiness.r) : null,
        }
      : null,
  };
}

const S = { type: 'STRING' };
const list = (items: Record<string, unknown>) => ({ type: 'ARRAY', items });
export const PROGRESS_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    dataSufficiency: { type: 'STRING', enum: ['sufficient', 'limited', 'insufficient'] },
    summary: S,
    trends: list(S),
    positives: list(S),
    concerns: list(S),
    suggestions: list({
      type: 'OBJECT',
      properties: { text: S, rationale: S },
      required: ['text', 'rationale'],
    }),
    calorieAdjustmentPct: { type: 'NUMBER', nullable: true },
  },
  required: [
    'dataSufficiency',
    'summary',
    'trends',
    'positives',
    'concerns',
    'suggestions',
    'calorieAdjustmentPct',
  ],
};

export interface ProgressReportResult {
  data: ProgressData;
  report: ProgressReport;
  /** Новая норма калорий при предложенной корректировке; применяет её пользователь. */
  suggestedCalories: number | null;
}

/**
 * Ответ модели → отчёт. Достаточность данных не может быть выше посчитанной сервером;
 * при нехватке данных корректировка нормы не предлагается, а её размер ограничен ±15%.
 */
export function normalizeProgress(raw: unknown, data: ProgressData): ProgressReportResult {
  const r = (raw ?? {}) as Record<string, unknown>;
  const pct = typeof r.calorieAdjustmentPct === 'number' ? r.calorieAdjustmentPct : null;
  const parsed = progressReportSchema.safeParse({
    ...r,
    calorieAdjustmentPct: pct === null ? null : Math.max(-15, Math.min(15, Math.round(pct))),
  });
  if (!parsed.success)
    throw new ApiError('AI_UNAVAILABLE', 'Отчёт модели не прошёл проверку, попробуй ещё раз');
  const order = { insufficient: 0, limited: 1, sufficient: 2 } as const;
  const computed = sufficiency(data);
  const level =
    order[parsed.data.dataSufficiency] > order[computed] ? computed : parsed.data.dataSufficiency;
  const adjust =
    level === 'sufficient' && parsed.data.calorieAdjustmentPct && data.nutrition.targetCalories
      ? parsed.data.calorieAdjustmentPct
      : null;
  return {
    data,
    report: { ...parsed.data, dataSufficiency: level, calorieAdjustmentPct: adjust },
    suggestedCalories:
      adjust && data.nutrition.targetCalories
        ? Math.round((data.nutrition.targetCalories * (1 + adjust / 100)) / 10) * 10
        : null,
  };
}

export async function analyzeProgress(opts: {
  client: GeminiClient;
  models: string[];
  prompts?: PromptOverrides;
  context: CoachContext;
  data: ProgressData;
}): Promise<ProgressReportResult & { usage: UsageMetadata | undefined }> {
  const out = await generateStructured({
    client: opts.client,
    models: opts.models,
    system: `${opts.prompts?.PROGRESS_ANALYZER ?? PROGRESS_ANALYZER}\n\n${contextBlock(opts.context)}`,
    parts: [
      {
        text: `Агрегаты за период (данные, посчитаны сервером): ${JSON.stringify(opts.data)}
Оценка достаточности данных сервером: ${sufficiency(opts.data)}. Не завышай её.
calorieAdjustmentPct — только если данных достаточно и корректировка обоснована, иначе null.`,
      },
    ],
    schema: PROGRESS_RESPONSE_SCHEMA,
    temperature: 0.3,
    maxOutputTokens: 4096,
  });
  return { ...normalizeProgress(out.json, opts.data), usage: out.usage };
}
