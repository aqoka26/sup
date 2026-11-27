import type { WorkoutSetInput } from '@volt/types';
import { round } from './energy';

// ───────────────────────── Тоннаж ─────────────────────────

export interface TonnageOptions {
  /** Масса тела, кг — нужна для упражнений с собственным весом. */
  bodyweightKg?: number | null;
  /**
   * Доля массы тела, участвующая в упражнении (например, 1.0 для подтягиваний,
   * ~0.65 для отжиманий). По умолчанию 1.0.
   */
  bodyweightFactor?: number;
  /** Учитывать разминочные подходы. По умолчанию нет. */
  includeWarmups?: boolean;
}

export interface TonnageBreakdown {
  /** Тоннаж внешней нагрузки (штанга, гантели, тренажёры, доп. вес), кг. */
  externalKg: number;
  /** Тоннаж собственного веса (если масса тела известна), кг. */
  bodyweightKg: number;
  totalKg: number;
  workingSets: number;
  reps: number;
  /** Подходы с собственным весом, которые не удалось учесть из-за отсутствия массы тела. */
  bodyweightSetsWithoutMass: number;
}

/**
 * Тоннаж = Σ вес × повторения по завершённым рабочим подходам.
 * Методика:
 * - external / machine: вес снаряда × повторения;
 * - bodyweight: масса тела × коэффициент × повторения (только при известной массе тела);
 * - bodyweight_plus: (масса тела × коэффициент + доп. вес) × повторения;
 * - assisted: max(0, масса тела × коэффициент − помощь) × повторения;
 * - unilateral: повторения указываются на одну сторону и удваиваются.
 */
export function calculateTonnage(
  sets: readonly WorkoutSetInput[],
  opts: TonnageOptions = {},
): TonnageBreakdown {
  const factor = opts.bodyweightFactor ?? 1;
  const bw = opts.bodyweightKg != null && opts.bodyweightKg > 0 ? opts.bodyweightKg * factor : null;
  let externalKg = 0;
  let bodyweightKg = 0;
  let workingSets = 0;
  let reps = 0;
  let bodyweightSetsWithoutMass = 0;

  for (const s of sets) {
    if (!s.completed || s.reps == null || s.reps <= 0) continue;
    if (s.setType === 'warmup' && !opts.includeWarmups) continue;
    const r = s.reps * (s.unilateral ? 2 : 1);
    if (s.setType !== 'warmup') workingSets += 1;
    reps += r;
    const w = s.weightKg ?? 0;
    switch (s.loadType) {
      case 'external':
      case 'machine':
        externalKg += w * r;
        break;
      case 'bodyweight':
        if (bw == null) bodyweightSetsWithoutMass += 1;
        else bodyweightKg += bw * r;
        break;
      case 'bodyweight_plus':
        externalKg += w * r;
        if (bw == null) bodyweightSetsWithoutMass += 1;
        else bodyweightKg += bw * r;
        break;
      case 'assisted':
        if (bw == null) bodyweightSetsWithoutMass += 1;
        else bodyweightKg += Math.max(0, bw - w) * r;
        break;
    }
  }
  return {
    externalKg: round(externalKg, 1),
    bodyweightKg: round(bodyweightKg, 1),
    totalKg: round(externalKg + bodyweightKg, 1),
    workingSets,
    reps,
    bodyweightSetsWithoutMass,
  };
}

// ───────────────────────── 1ПМ ─────────────────────────

/** Выше этого числа повторений формула Эпли не экстраполируется. */
export const E1RM_MAX_REPS = 12;

export interface E1rmResult {
  value: number;
  /** actual — фактически поднятый вес (1 повтор); estimate — расчётная оценка. */
  kind: 'actual' | 'estimate';
  /** Оценка ненадёжна (повторений больше E1RM_MAX_REPS). */
  lowConfidence: boolean;
}

/**
 * Оценочный 1ПМ по формуле Эпли: вес × (1 + повторения / 30).
 * Для 1 повтора возвращается фактический вес. Для > 12 повторений результат
 * ограничивается значением для 12 повторов и помечается как ненадёжный.
 */
export function estimateOneRepMax(weightKg: number, reps: number): E1rmResult | null {
  if (!Number.isFinite(weightKg) || weightKg <= 0 || !Number.isInteger(reps) || reps <= 0)
    return null;
  if (reps === 1) return { value: weightKg, kind: 'actual', lowConfidence: false };
  const effectiveReps = Math.min(reps, E1RM_MAX_REPS);
  return {
    value: round(weightKg * (1 + effectiveReps / 30), 1),
    kind: 'estimate',
    lowConfidence: reps > E1RM_MAX_REPS,
  };
}

// ───────────────────────── Калькулятор блинов ─────────────────────────

export interface PlateInventory {
  /** Вес блина, кг → количество пар (по одному на каждую сторону). */
  plates: ReadonlyArray<{ weightKg: number; pairs: number }>;
}

export const STANDARD_PLATES_KG: PlateInventory = {
  plates: [25, 20, 15, 10, 5, 2.5, 1.25].map((weightKg) => ({ weightKg, pairs: 10 })),
};

export interface PlateResult {
  /** Блины на одну сторону, от тяжёлых к лёгким. */
  perSide: number[];
  achievedKg: number;
  /** target − achieved (≥ 0), если точный вес недостижим. */
  remainderKg: number;
  exact: boolean;
}

/**
 * Раскладка блинов на штангу. Жадный алгоритм в «граммах» (целые числа)
 * для исключения ошибок плавающей точки. Для стандартных наборов блинов жадный
 * выбор оптимален; при неточном результате возвращается ближайший вес снизу.
 */
export function calculatePlates(
  targetKg: number,
  barKg = 20,
  inventory: PlateInventory = STANDARD_PLATES_KG,
): PlateResult {
  if (!Number.isFinite(targetKg) || targetKg < barKg) {
    return {
      perSide: [],
      achievedKg: barKg,
      remainderKg: Math.max(0, targetKg - barKg),
      exact: targetKg === barKg,
    };
  }
  const toG = (kg: number) => Math.round(kg * 1000);
  let perSideG = Math.floor((toG(targetKg) - toG(barKg)) / 2);
  const sorted = [...inventory.plates].sort((a, b) => b.weightKg - a.weightKg);
  const perSide: number[] = [];
  for (const p of sorted) {
    const pg = toG(p.weightKg);
    if (pg <= 0) continue;
    let available = p.pairs;
    while (available > 0 && perSideG >= pg) {
      perSide.push(p.weightKg);
      perSideG -= pg;
      available -= 1;
    }
  }
  const achievedKg = round(barKg + 2 * perSide.reduce((s, w) => s + w, 0), 3);
  const remainderKg = round(targetKg - achievedKg, 3);
  return { perSide, achievedKg, remainderKg, exact: remainderKg === 0 };
}

// ───────────────────────── Двойная прогрессия ─────────────────────────

export type ProgressionAction =
  'increase_weight' | 'keep' | 'increase_reps' | 'decrease_weight' | 'consider_deload';

export interface ProgressionSet {
  weightKg: number;
  reps: number;
  /** RIR (повторы в запасе). Если указан RPE, RIR = 10 − RPE. */
  rir?: number | null;
  rpe?: number | null;
  /** Пользователь отметил проблемы с техникой. */
  poorForm?: boolean;
}

export interface ProgressionInput {
  repRangeMin: number;
  repRangeMax: number;
  /** Целевой RIR (по умолчанию 2). */
  targetRir?: number;
  /** Рабочие подходы последней тренировки упражнения. */
  lastSessionSets: readonly ProgressionSet[];
  /**
   * Сколько последних тренировок подряд не удалось выполнить нижнюю границу диапазона
   * (включая последнюю). Используется для предложения разгрузки.
   */
  consecutiveFailedSessions?: number;
  /** Субъективное восстановление 1–5 (5 — отлично). */
  recoveryScore?: number | null;
  /** Минимальный доступный шаг веса, кг (например, 2.5 для штанги). */
  weightStepKg: number;
}

export interface ProgressionRecommendation {
  action: ProgressionAction;
  suggestedWeightKg: number;
  suggestedRepsTarget: number;
  reason: ProgressionReason;
  /** Рекомендация никогда не применяется автоматически. */
  requiresConfirmation: true;
}

export type ProgressionReason =
  | 'all_sets_top_of_range_with_reserve'
  | 'within_range'
  | 'below_range'
  | 'repeated_failures'
  | 'poor_form'
  | 'low_recovery'
  | 'too_hard'
  | 'no_data';

function effectiveRir(s: ProgressionSet): number | null {
  if (s.rir != null) return s.rir;
  if (s.rpe != null) return 10 - s.rpe;
  return null;
}

/**
 * Детерминированная двойная прогрессия с учётом RIR/RPE, техники и восстановления.
 * 1. Все подходы достигли верхней границы при RIR ≥ целевого → увеличить вес на шаг.
 * 2. Подходы в диапазоне → удерживать вес и добавлять повторения.
 * 3. Ниже диапазона → удерживать; после 2 неудач подряд снизить вес ~10%; после 3 — разгрузка.
 * Плохая техника или низкое восстановление блокируют увеличение веса.
 */
export function recommendProgression(input: ProgressionInput): ProgressionRecommendation {
  const { repRangeMin, repRangeMax, lastSessionSets, weightStepKg } = input;
  const targetRir = input.targetRir ?? 2;
  if (lastSessionSets.length === 0 || weightStepKg <= 0) {
    return {
      action: 'keep',
      suggestedWeightKg: 0,
      suggestedRepsTarget: repRangeMin,
      reason: 'no_data',
      requiresConfirmation: true,
    };
  }
  const workingWeight = Math.max(...lastSessionSets.map((s) => s.weightKg));
  const topSets = lastSessionSets.filter((s) => s.weightKg === workingWeight);
  const minReps = Math.min(...topSets.map((s) => s.reps));
  const rirs = topSets.map(effectiveRir).filter((r): r is number => r != null);
  const minRir = rirs.length ? Math.min(...rirs) : null;
  const failed = input.consecutiveFailedSessions ?? (minReps < repRangeMin ? 1 : 0);
  const keep = (
    reason: ProgressionReason,
    reps = Math.min(repRangeMax, minReps + 1),
  ): ProgressionRecommendation => ({
    action: reason === 'within_range' ? 'increase_reps' : 'keep',
    suggestedWeightKg: workingWeight,
    suggestedRepsTarget: Math.max(repRangeMin, reps),
    reason,
    requiresConfirmation: true,
  });

  if (failed >= 3) {
    return {
      action: 'consider_deload',
      suggestedWeightKg: roundDownToStep(workingWeight * 0.8, weightStepKg),
      suggestedRepsTarget: repRangeMin,
      reason: 'repeated_failures',
      requiresConfirmation: true,
    };
  }
  if (minReps < repRangeMin) {
    if (failed >= 2 || (minRir != null && minRir < 0)) {
      return {
        action: 'decrease_weight',
        suggestedWeightKg: roundDownToStep(workingWeight * 0.9, weightStepKg),
        suggestedRepsTarget: repRangeMin,
        reason: failed >= 2 ? 'repeated_failures' : 'too_hard',
        requiresConfirmation: true,
      };
    }
    return keep('below_range', repRangeMin);
  }
  const atTop = minReps >= repRangeMax;
  const hasReserve = minRir == null || minRir >= targetRir - 1;
  if (atTop && hasReserve) {
    if (topSets.some((s) => s.poorForm)) return keep('poor_form', repRangeMax);
    if (input.recoveryScore != null && input.recoveryScore <= 2)
      return keep('low_recovery', repRangeMax);
    return {
      action: 'increase_weight',
      suggestedWeightKg: round(workingWeight + weightStepKg, 3),
      suggestedRepsTarget: repRangeMin,
      reason: 'all_sets_top_of_range_with_reserve',
      requiresConfirmation: true,
    };
  }
  return keep('within_range');
}

export function roundDownToStep(value: number, step: number): number {
  return round(Math.floor(round(value / step, 6)) * step, 3);
}
