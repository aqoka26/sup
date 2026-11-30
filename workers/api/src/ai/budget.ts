import { ApiError } from '../errors';
import type { UsageMetadata } from './gemini';

/**
 * Учёт расхода ИИ (раздел 27 спецификации): дневной лимит запросов на пользователя,
 * отдельные лимиты для фото и видео, общий дневной бюджет и аварийный выключатель.
 * Резерв создаётся до вызова модели одним атомарным INSERT ... SELECT, поэтому параллельные
 * запросы не превышают лимит. После ответа резерв фиксируется с фактическими токенами,
 * при ошибке до ответа модели — освобождается и не считается.
 */
export type AiFeature =
  | 'chat'
  | 'food_photo'
  | 'label_photo'
  | 'video_technique'
  | 'workout_plan'
  | 'meal_plan'
  | 'fridge'
  | 'progress_report'
  | 'voice_parse';

export type ModelTask = 'chat' | 'vision' | 'video' | 'structured' | 'complex';

export interface AiLimits {
  dailyRequests: number;
  dailyPhotoAnalyses: number;
  dailyVideoAnalyses: number;
  dailyBudgetMicros: number;
  monthlyBudgetMicros: number;
  maxConcurrentJobs: number;
}

export const FALLBACK_LIMITS: AiLimits = {
  dailyRequests: 100,
  dailyPhotoAnalyses: 20,
  dailyVideoAnalyses: 3,
  dailyBudgetMicros: 200_000,
  monthlyBudgetMicros: 3_000_000,
  maxConcurrentJobs: 2,
};

const PHOTO_FEATURES: AiFeature[] = ['food_photo', 'label_photo', 'fridge'];

async function config<T>(db: D1Database, key: string): Promise<T | null> {
  const row = await db
    .prepare('SELECT value_json FROM app_configurations WHERE key = ?')
    .bind(key)
    .first<{ value_json: string }>();
  if (!row) return null;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return null;
  }
}

export async function effectiveLimits(db: D1Database, userId: string): Promise<AiLimits> {
  const [defaults, own] = await Promise.all([
    config<Partial<AiLimits>>(db, 'ai.default_limits'),
    db
      .prepare(
        `SELECT daily_requests, daily_photo_analyses, daily_video_analyses, daily_budget_micros,
                monthly_budget_micros, max_concurrent_jobs FROM ai_usage_limits WHERE user_id = ?`,
      )
      .bind(userId)
      .first<{
        daily_requests: number | null;
        daily_photo_analyses: number | null;
        daily_video_analyses: number | null;
        daily_budget_micros: number | null;
        monthly_budget_micros: number | null;
        max_concurrent_jobs: number | null;
      }>(),
  ]);
  const base = { ...FALLBACK_LIMITS, ...(defaults ?? {}) };
  return {
    dailyRequests: own?.daily_requests ?? base.dailyRequests,
    dailyPhotoAnalyses: own?.daily_photo_analyses ?? base.dailyPhotoAnalyses,
    dailyVideoAnalyses: own?.daily_video_analyses ?? base.dailyVideoAnalyses,
    dailyBudgetMicros: own?.daily_budget_micros ?? base.dailyBudgetMicros,
    monthlyBudgetMicros: own?.monthly_budget_micros ?? base.monthlyBudgetMicros,
    maxConcurrentJobs: own?.max_concurrent_jobs ?? base.maxConcurrentJobs,
  };
}

export interface ModelChoice {
  model: string;
  inputPriceMicros: number;
  outputPriceMicros: number;
}

/**
 * Модель задачи: переменная окружения, затем ai_model_configs, затем значение по умолчанию.
 * По умолчанию используются алиасы *-latest: Google выводит конкретные версии из доступа для новых ключей.
 */
export async function modelFor(
  db: D1Database,
  task: ModelTask,
  envOverride: string | undefined,
  fallback: string,
): Promise<ModelChoice> {
  const row = await db
    .prepare(
      'SELECT model_id, input_price_micros, output_price_micros, enabled FROM ai_model_configs WHERE task = ?',
    )
    .bind(task)
    .first<{
      model_id: string;
      input_price_micros: number;
      output_price_micros: number;
      enabled: number;
    }>();
  if (row && row.enabled === 0)
    throw new ApiError('AI_UNAVAILABLE', 'Эта функция ИИ временно отключена');
  return {
    model: envOverride || row?.model_id || fallback,
    inputPriceMicros: row?.input_price_micros ?? 0,
    outputPriceMicros: row?.output_price_micros ?? 0,
  };
}

export const utcDate = (now: Date) => now.toISOString().slice(0, 10);

/** Стоимость в микро-долларах по ценам за 1 млн токенов. Токены рассуждений считаются выходными. */
export function costMicros(usage: UsageMetadata | undefined, choice: ModelChoice): number {
  if (!usage) return 0;
  const input = usage.promptTokenCount ?? 0;
  const output = (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0);
  return Math.round(
    (input * choice.inputPriceMicros + output * choice.outputPriceMicros) / 1_000_000,
  );
}

export interface Reservation {
  id: string;
}

export async function reserveUsage(
  db: D1Database,
  userId: string,
  feature: AiFeature,
  choice: ModelChoice,
  now: Date,
): Promise<Reservation> {
  if ((await config<boolean>(db, 'ai.kill_switch')) === true) throw new ApiError('AI_UNAVAILABLE');
  const limits = await effectiveLimits(db, userId);
  const day = utcDate(now);
  const month = day.slice(0, 7);
  const globalBudget = (await config<number>(db, 'ai.global_daily_budget_micros')) ?? 0;

  const featureLimit =
    feature === 'video_technique'
      ? limits.dailyVideoAnalyses
      : PHOTO_FEATURES.includes(feature)
        ? limits.dailyPhotoAnalyses
        : Number.MAX_SAFE_INTEGER;
  const featureList =
    feature === 'video_technique'
      ? ['video_technique']
      : PHOTO_FEATURES.includes(feature)
        ? PHOTO_FEATURES
        : [];

  const id = crypto.randomUUID();
  const placeholders = featureList.map(() => '?').join(',') || "''";
  const spent = 'coalesce(actual_cost_micros, reserved_cost_micros)';
  const res = await db
    .prepare(
      `INSERT INTO ai_usage (id, user_id, feature, model, status, reserved_cost_micros, usage_date, created_at)
       SELECT ?, ?, ?, ?, 'reserved', 0, ?, ?
       WHERE (SELECT count(*) FROM ai_usage WHERE user_id = ? AND usage_date = ? AND status <> 'released') < ?
         AND (SELECT count(*) FROM ai_usage WHERE user_id = ? AND usage_date = ? AND status <> 'released'
              AND feature IN (${placeholders})) < ?
         AND (SELECT coalesce(sum(${spent}), 0) FROM ai_usage
              WHERE user_id = ? AND usage_date = ? AND status <> 'released') < ?
         AND (SELECT coalesce(sum(${spent}), 0) FROM ai_usage
              WHERE user_id = ? AND usage_date LIKE ? AND status <> 'released') < ?
         AND (? = 0 OR (SELECT coalesce(sum(${spent}), 0) FROM ai_usage
              WHERE usage_date = ? AND status <> 'released') < ?)`,
    )
    .bind(
      id,
      userId,
      feature,
      choice.model,
      day,
      now.toISOString(),
      userId,
      day,
      limits.dailyRequests,
      userId,
      day,
      ...featureList,
      featureLimit,
      userId,
      day,
      limits.dailyBudgetMicros,
      userId,
      `${month}-%`,
      limits.monthlyBudgetMicros,
      globalBudget,
      day,
      globalBudget,
    )
    .run();
  if (!res.meta.changes) throw new ApiError('AI_LIMIT_REACHED');
  return { id };
}

export async function commitUsage(
  db: D1Database,
  r: Reservation,
  usage: UsageMetadata | undefined,
  choice: ModelChoice,
  now: Date,
): Promise<void> {
  await db
    .prepare(
      `UPDATE ai_usage SET status = 'committed', actual_cost_micros = ?, input_tokens = ?, output_tokens = ?,
         finalized_at = ? WHERE id = ?`,
    )
    .bind(
      costMicros(usage, choice),
      usage?.promptTokenCount ?? null,
      usage ? (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) : null,
      now.toISOString(),
      r.id,
    )
    .run();
}

export async function releaseUsage(db: D1Database, r: Reservation, now: Date): Promise<void> {
  await db
    .prepare(
      `UPDATE ai_usage SET status = 'released', finalized_at = ? WHERE id = ? AND status = 'reserved'`,
    )
    .bind(now.toISOString(), r.id)
    .run();
}

/** Сколько запросов осталось сегодня (для экрана чата). */
export async function usageToday(
  db: D1Database,
  userId: string,
  now: Date,
): Promise<{ used: number; limit: number }> {
  const limits = await effectiveLimits(db, userId);
  const row = await db
    .prepare(
      `SELECT count(*) AS n FROM ai_usage WHERE user_id = ? AND usage_date = ? AND status <> 'released'`,
    )
    .bind(userId, utcDate(now))
    .first<{ n: number }>();
  return { used: row?.n ?? 0, limit: limits.dailyRequests };
}

export function addUsage(
  a: UsageMetadata | undefined,
  b: UsageMetadata | undefined,
): UsageMetadata | undefined {
  if (!a) return b;
  if (!b) return a;
  return {
    promptTokenCount: (a.promptTokenCount ?? 0) + (b.promptTokenCount ?? 0),
    candidatesTokenCount: (a.candidatesTokenCount ?? 0) + (b.candidatesTokenCount ?? 0),
    thoughtsTokenCount: (a.thoughtsTokenCount ?? 0) + (b.thoughtsTokenCount ?? 0),
    totalTokenCount: (a.totalTokenCount ?? 0) + (b.totalTokenCount ?? 0),
  };
}
