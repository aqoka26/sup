import type { LoadType, SetType } from '@volt/types';
import { round } from './energy';
import { addDays } from './time';
import { estimateOneRepMax, type E1rmResult } from './training';
import type { DatedValue } from './trends';

// ───────────────────────── Периоды графиков ─────────────────────────

export const CHART_PERIODS = ['week', 'month', '3m', '6m', 'year', 'all'] as const;
export type ChartPeriod = (typeof CHART_PERIODS)[number];

/** Длина периода в днях (включая сегодня); null — «всё время». */
export const PERIOD_DAYS: Record<ChartPeriod, number | null> = {
  week: 7,
  month: 30,
  '3m': 91,
  '6m': 183,
  year: 365,
  all: null,
};

export interface DateRange {
  /** Первая дата включительно; null — без ограничения. */
  from: string | null;
  /** Последняя дата включительно. */
  to: string;
}

export function periodRange(period: ChartPeriod, today: string): DateRange {
  const days = PERIOD_DAYS[period];
  return { from: days === null ? null : addDays(today, -(days - 1)), to: today };
}

/** Предыдущий период той же длины (для сравнения). Для «всё время» сравнения нет. */
export function previousPeriodRange(period: ChartPeriod, today: string): DateRange | null {
  const days = PERIOD_DAYS[period];
  if (days === null) return null;
  const to = addDays(today, -days);
  return { from: addDays(to, -(days - 1)), to };
}

export function inRange(date: string, range: DateRange): boolean {
  return (range.from === null || date >= range.from) && date <= range.to;
}

export function filterRange(points: readonly DatedValue[], range: DateRange): DatedValue[] {
  return points.filter((p) => inRange(p.date, range)).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Свести несколько значений за день в одно: sum — для калорий, воды, тоннажа;
 * last — для замеров (берётся последнее по порядку во входном массиве); max — для рекордов.
 * Дни без значений в результат не попадают (не превращаются в ноль).
 */
export function aggregateByDay(
  points: readonly DatedValue[],
  mode: 'sum' | 'last' | 'max' | 'mean',
): DatedValue[] {
  const byDay = new Map<string, number[]>();
  for (const p of points) {
    if (!Number.isFinite(p.value)) continue;
    const list = byDay.get(p.date) ?? [];
    list.push(p.value);
    byDay.set(p.date, list);
  }
  return [...byDay.entries()]
    .map(([date, vs]) => {
      const value =
        mode === 'sum'
          ? vs.reduce((s, v) => s + v, 0)
          : mode === 'max'
            ? Math.max(...vs)
            : mode === 'mean'
              ? vs.reduce((s, v) => s + v, 0) / vs.length
              : vs[vs.length - 1]!;
      return { date, value: round(value, 2) };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface SeriesSummary {
  count: number;
  first: DatedValue | null;
  last: DatedValue | null;
  min: number | null;
  max: number | null;
  mean: number | null;
  /** last − first (для замеров) — изменение за период. */
  change: number | null;
}

export function summarizeSeries(points: readonly DatedValue[]): SeriesSummary {
  if (points.length === 0) {
    return { count: 0, first: null, last: null, min: null, max: null, mean: null, change: null };
  }
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date));
  const values = sorted.map((p) => p.value);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  return {
    count: sorted.length,
    first,
    last,
    min: Math.min(...values),
    max: Math.max(...values),
    mean: round(values.reduce((s, v) => s + v, 0) / values.length, 2),
    change: sorted.length > 1 ? round(last.value - first.value, 2) : null,
  };
}

export interface PeriodComparison {
  current: number | null;
  previous: number | null;
  /** current − previous; null, если в одном из периодов нет данных. */
  delta: number | null;
  /** Относительное изменение, %; null при отсутствии данных или нулевой базе. */
  deltaPercent: number | null;
  currentDays: number;
  previousDays: number;
}

/**
 * Сравнение текущего и предыдущего периода. mean — среднее по дням с данными
 * (калории, белок, сон), sum — сумма (тоннаж, подходы), last — последнее значение (вес, объёмы).
 * Дни без данных не считаются нулями.
 */
export function comparePeriods(
  dailyPoints: readonly DatedValue[],
  period: ChartPeriod,
  today: string,
  mode: 'mean' | 'sum' | 'last',
): PeriodComparison | null {
  const prevRange = previousPeriodRange(period, today);
  if (!prevRange) return null;
  const cur = filterRange(dailyPoints, periodRange(period, today));
  const prev = filterRange(dailyPoints, prevRange);
  const agg = (pts: DatedValue[]): number | null => {
    if (pts.length === 0) return null;
    if (mode === 'last') return pts[pts.length - 1]!.value;
    const sum = pts.reduce((s, p) => s + p.value, 0);
    return round(mode === 'sum' ? sum : sum / pts.length, 2);
  };
  const current = agg(cur);
  const previous = agg(prev);
  const delta = current !== null && previous !== null ? round(current - previous, 2) : null;
  return {
    current,
    previous,
    delta,
    deltaPercent:
      delta !== null && previous !== null && previous !== 0
        ? round((delta / Math.abs(previous)) * 100, 1)
        : null,
    currentDays: cur.length,
    previousDays: prev.length,
  };
}

// ───────────────────────── Единицы замеров ─────────────────────────

export const KG_PER_LB = 0.45359237;
export const CM_PER_IN = 2.54;

/** Перевод значения замера в базовые единицы (кг, см, %). */
export function toBaseUnit(value: number, unit: 'kg' | 'lb' | 'cm' | 'in' | 'percent'): number {
  if (unit === 'lb') return round(value * KG_PER_LB, 2);
  if (unit === 'in') return round(value * CM_PER_IN, 2);
  return value;
}

export interface MeasurementLike {
  localDate: string;
  measuredAt: string;
  values: readonly {
    metric: string;
    side?: 'none' | 'left' | 'right';
    value: number;
    unit: 'kg' | 'lb' | 'cm' | 'in' | 'percent';
  }[];
}

/**
 * Ряд значений одного показателя по замерам (в базовых единицах). Если за день
 * несколько замеров, берётся последний по времени. История не перезаписывается:
 * функция только читает все замеры.
 */
export function measurementSeries(
  measurements: readonly MeasurementLike[],
  metric: string,
  side: 'none' | 'left' | 'right' = 'none',
): DatedValue[] {
  const sorted = [...measurements].sort((a, b) => a.measuredAt.localeCompare(b.measuredAt));
  const points: DatedValue[] = [];
  for (const m of sorted) {
    const v = m.values.find((x) => x.metric === metric && (x.side ?? 'none') === side);
    if (v) points.push({ date: m.localDate, value: toBaseUnit(v.value, v.unit) });
  }
  return aggregateByDay(points, 'last');
}

// ───────────────────────── Силовые показатели ─────────────────────────

export interface StrengthSet {
  exerciseId: string;
  localDate: string;
  setType: SetType;
  loadType: LoadType;
  weightKg: number | null;
  reps: number | null;
  completed: boolean;
}

export interface ExerciseRecords {
  exerciseId: string;
  /** Фактический 1ПМ: наибольший вес, поднятый на 1 повторение. */
  actual1Rm: { weightKg: number; date: string } | null;
  /** Наибольший оценочный 1ПМ (формула Эпли) среди подходов на 2–12 повторений. */
  estimated1Rm: { value: number; weightKg: number; reps: number; date: string } | null;
  /** Наибольший рабочий вес (любое число повторений). */
  heaviest: { weightKg: number; reps: number; date: string } | null;
  /** Наибольшее число повторений в подходе (для подтягиваний и упражнений с собственным весом). */
  mostReps: { reps: number; weightKg: number | null; date: string } | null;
  /** Лучший оценочный/фактический 1ПМ по дням — для графика. */
  e1rmByDay: DatedValue[];
  workingSets: number;
}

const isWorking = (s: StrengthSet) =>
  s.completed && s.setType !== 'warmup' && s.reps !== null && s.reps > 0;

/**
 * Личные рекорды по упражнению. Фактический рекорд (вес на 1 повтор) и расчётная
 * оценка хранятся раздельно; оценки на > 12 повторений не используются.
 * Для упражнений с собственным весом без доп. веса считается только рекорд повторений.
 */
export function exerciseRecords(exerciseId: string, sets: readonly StrengthSet[]): ExerciseRecords {
  const own = sets.filter((s) => s.exerciseId === exerciseId && isWorking(s));
  let actual1Rm: ExerciseRecords['actual1Rm'] = null;
  let estimated1Rm: ExerciseRecords['estimated1Rm'] = null;
  let heaviest: ExerciseRecords['heaviest'] = null;
  let mostReps: ExerciseRecords['mostReps'] = null;
  const daily: DatedValue[] = [];

  for (const s of own) {
    const reps = s.reps!;
    const external = s.loadType === 'external' || s.loadType === 'machine';
    const weighted =
      s.weightKg !== null && s.weightKg > 0 && (external || s.loadType === 'bodyweight_plus');
    if (!mostReps || reps > mostReps.reps) {
      mostReps = { reps, weightKg: s.weightKg, date: s.localDate };
    }
    if (!weighted) continue;
    const w = s.weightKg!;
    if (!heaviest || w > heaviest.weightKg || (w === heaviest.weightKg && reps > heaviest.reps)) {
      heaviest = { weightKg: w, reps, date: s.localDate };
    }
    const e: E1rmResult | null = estimateOneRepMax(w, reps);
    if (!e || e.lowConfidence) continue;
    if (e.kind === 'actual') {
      if (!actual1Rm || w > actual1Rm.weightKg) actual1Rm = { weightKg: w, date: s.localDate };
    } else if (!estimated1Rm || e.value > estimated1Rm.value) {
      estimated1Rm = { value: e.value, weightKg: w, reps, date: s.localDate };
    }
    daily.push({ date: s.localDate, value: e.value });
  }
  return {
    exerciseId,
    actual1Rm,
    estimated1Rm,
    heaviest,
    mostReps,
    e1rmByDay: aggregateByDay(daily, 'max'),
    workingSets: own.length,
  };
}

/** Упражнения, по которым есть рабочие подходы, — от самого частого. */
export function trainedExercises(sets: readonly StrengthSet[]): string[] {
  const counts = new Map<string, number>();
  for (const s of sets)
    if (isWorking(s)) counts.set(s.exerciseId, (counts.get(s.exerciseId) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => id);
}

// ───────────────────────── Восстановление ─────────────────────────

export interface RecoveryInputs {
  sleepMinutes: number | null;
  sleepQuality: number | null;
  fatigue: number | null;
  stress: number | null;
  soreness: number | null;
}

/**
 * Ориентировочная самооценка готовности 1–5 по субъективным данным.
 * Это не медицинский показатель: усреднение известных оценок, где усталость,
 * стресс и болезненность инвертируются; сон < 6 ч снижает оценку на 0.5.
 * Возвращает null, если данных нет.
 */
export function estimateReadiness(r: RecoveryInputs): number | null {
  const parts: number[] = [];
  if (r.sleepQuality !== null) parts.push(r.sleepQuality);
  if (r.fatigue !== null) parts.push(6 - r.fatigue);
  if (r.stress !== null) parts.push(6 - r.stress);
  if (r.soreness !== null) parts.push(6 - r.soreness);
  if (parts.length === 0 && r.sleepMinutes === null) return null;
  let score = parts.length ? parts.reduce((s, v) => s + v, 0) / parts.length : 3;
  if (r.sleepMinutes !== null && r.sleepMinutes < 360) score -= 0.5;
  return round(Math.min(5, Math.max(1, score)), 1);
}

/** Длительность сна в минутах между отходом ко сну и пробуждением (через полночь). */
export function sleepDurationMinutes(bedTime: string, wakeTime: string): number | null {
  const parse = (t: string) => {
    const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(t);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const a = parse(bedTime);
  const b = parse(wakeTime);
  if (a === null || b === null) return null;
  const d = (b - a + 1440) % 1440;
  return d === 0 ? null : d;
}
