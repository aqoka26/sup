import { round } from './energy';
import { addDays } from './time';

export interface DatedValue {
  /** Локальная дата YYYY-MM-DD. */
  date: string;
  value: number;
}

/**
 * Скользящее среднее по календарным дням (окно `windowDays`), а не по числу точек:
 * пропущенные дни не заменяются нулями. Точка выдаётся только для дней с измерением.
 */
export function movingAverage(points: readonly DatedValue[], windowDays = 7): DatedValue[] {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  return sorted.map((p) => {
    const from = addDays(p.date, -(windowDays - 1));
    const window = sorted.filter((q) => q.date >= from && q.date <= p.date);
    const avg = window.reduce((s, q) => s + q.value, 0) / window.length;
    return { date: p.date, value: round(avg, 2) };
  });
}

function dayIndex(date: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export interface LinearTrend {
  /** Изменение в единицах value в сутки. */
  slopePerDay: number;
  intercept: number;
  /** Стандартная ошибка наклона — для отображения неопределённости прогноза. */
  slopeStdError: number | null;
  n: number;
}

/** Линейная регрессия (метод наименьших квадратов) по календарным дням. */
export function linearTrend(points: readonly DatedValue[]): LinearTrend | null {
  if (points.length < 2) return null;
  const xs = points.map((p) => dayIndex(p.date));
  const x0 = Math.min(...xs);
  const x = xs.map((v) => v - x0);
  const y = points.map((p) => p.value);
  const n = points.length;
  const mx = x.reduce((s, v) => s + v, 0) / n;
  const my = y.reduce((s, v) => s + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (x[i]! - mx) ** 2;
    sxy += (x[i]! - mx) * (y[i]! - my);
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let slopeStdError: number | null = null;
  if (n > 2) {
    let sse = 0;
    for (let i = 0; i < n; i++) sse += (y[i]! - (intercept + slope * x[i]!)) ** 2;
    slopeStdError = Math.sqrt(sse / (n - 2) / sxx);
  }
  return { slopePerDay: slope, intercept, slopeStdError, n };
}

export interface AdaptiveCaloriesInput {
  /** Взвешивания за период анализа. */
  weights: readonly DatedValue[];
  /** Дни, в которые дневник питания был заполнен (локальные даты). */
  loggedDays: readonly string[];
  currentTargetKcal: number;
  goal: 'muscle_gain' | 'fat_loss' | 'maintenance' | 'recomposition';
  /** Последнее изменение цели — до этой даты данные не учитываются. */
  goalChangedOn?: string | null;
  /** Последняя дата периода анализа (обычно сегодня). */
  today: string;
}

export type AdaptiveStatus =
  'insufficient_data' | 'low_adherence' | 'on_track' | 'suggest_increase' | 'suggest_decrease';

export interface AdaptiveCaloriesResult {
  status: AdaptiveStatus;
  /** Предлагаемое изменение, ккал (всегда требует подтверждения пользователя). */
  suggestedDeltaKcal: number;
  observedWeeklyChangeKg: number | null;
  targetWeeklyChangeKg: { min: number; max: number };
  requiresConfirmation: true;
}

/** Энергетический эквивалент 1 кг массы тела, ккал (приближение). */
export const KCAL_PER_KG_BODY_MASS = 7700;
export const ADAPTIVE_MIN_DAYS = 14;
export const ADAPTIVE_MIN_WEIGHINS = 8;
export const ADAPTIVE_MIN_ADHERENCE = 0.7;
export const ADAPTIVE_MAX_STEP_KCAL = 150;

/**
 * Адаптивная корректировка калорийности. Не реагирует на единичные измерения:
 * нужно ≥ 14 дней, ≥ 8 взвешиваний и ≥ 70% заполненных дней дневника.
 * Корректировка ограничена ±150 ккал за шаг и применяется только после подтверждения.
 */
export function suggestCalorieAdjustment(input: AdaptiveCaloriesInput): AdaptiveCaloriesResult {
  const from =
    input.goalChangedOn && input.goalChangedOn > addDays(input.today, -27)
      ? input.goalChangedOn
      : addDays(input.today, -27);
  const weights = input.weights.filter((w) => w.date >= from && w.date <= input.today);
  const days = dayIndex(input.today) - dayIndex(from) + 1;
  const targetRange = {
    muscle_gain: { min: 0.1, max: 0.35 },
    fat_loss: { min: -0.9, max: -0.25 },
    recomposition: { min: -0.25, max: 0.1 },
    maintenance: { min: -0.15, max: 0.15 },
  }[input.goal];
  const base = {
    suggestedDeltaKcal: 0,
    targetWeeklyChangeKg: targetRange,
    requiresConfirmation: true as const,
  };

  const span = weights.length
    ? dayIndex(weights[weights.length - 1]!.date) - dayIndex(weights[0]!.date)
    : 0;
  if (
    days < ADAPTIVE_MIN_DAYS ||
    weights.length < ADAPTIVE_MIN_WEIGHINS ||
    span < ADAPTIVE_MIN_DAYS - 1
  ) {
    return { ...base, status: 'insufficient_data', observedWeeklyChangeKg: null };
  }
  const logged = new Set(input.loggedDays.filter((d) => d >= from && d <= input.today));
  if (logged.size / days < ADAPTIVE_MIN_ADHERENCE) {
    return { ...base, status: 'low_adherence', observedWeeklyChangeKg: null };
  }
  const trend = linearTrend(movingAverage(weights, 7));
  if (!trend) return { ...base, status: 'insufficient_data', observedWeeklyChangeKg: null };
  const weekly = trend.slopePerDay * 7;
  const observed = round(weekly, 2);
  if (weekly >= targetRange.min && weekly <= targetRange.max) {
    return { ...base, status: 'on_track', observedWeeklyChangeKg: observed };
  }
  const targetMid = (targetRange.min + targetRange.max) / 2;
  const dailyGapKcal = ((targetMid - weekly) * KCAL_PER_KG_BODY_MASS) / 7;
  const delta = Math.max(
    -ADAPTIVE_MAX_STEP_KCAL,
    Math.min(ADAPTIVE_MAX_STEP_KCAL, Math.round(dailyGapKcal / 10) * 10),
  );
  return {
    ...base,
    status: delta > 0 ? 'suggest_increase' : 'suggest_decrease',
    suggestedDeltaKcal: delta,
    observedWeeklyChangeKg: observed,
  };
}
