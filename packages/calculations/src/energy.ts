import type { ActivityLevel, BmrSex, GoalType, NutritionTargets } from '@volt/types';

/** Энергетические коэффициенты, ккал на грамм. */
export const KCAL_PER_GRAM = { protein: 4, carbs: 4, fat: 9 } as const;

/** Коэффициенты активности для TDEE. */
export const ACTIVITY_MULTIPLIERS: Record<ActivityLevel, number> = {
  minimal: 1.2,
  light: 1.375,
  moderate: 1.55,
  high: 1.725,
  very_high: 1.9,
};

export const ADULT_AGE = 18;

export interface BmrInput {
  sex: BmrSex;
  weightKg: number;
  heightCm: number;
  ageYears: number;
}

function assertPositiveFinite(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number, got ${value}`);
  }
}

/**
 * BMR по формуле Миффлина — Сан Жеора, ккал/сутки.
 * Мужчины: 10·вес + 6.25·рост − 5·возраст + 5
 * Женщины: 10·вес + 6.25·рост − 5·возраст − 161
 */
export function calculateBmr({ sex, weightKg, heightCm, ageYears }: BmrInput): number {
  assertPositiveFinite('weightKg', weightKg);
  assertPositiveFinite('heightCm', heightCm);
  assertPositiveFinite('ageYears', ageYears);
  const base = 10 * weightKg + 6.25 * heightCm - 5 * ageYears;
  return base + (sex === 'male' ? 5 : -161);
}

/** TDEE = BMR × коэффициент активности. Это стартовая оценка, а не измерение. */
export function calculateTdee(bmr: number, activity: ActivityLevel): number {
  assertPositiveFinite('bmr', bmr);
  return bmr * ACTIVITY_MULTIPLIERS[activity];
}

/** Полных лет на дату `on` (обе даты YYYY-MM-DD). */
export function ageFromBirthDate(birthDate: string, on: string): number {
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  const [oy, om, od] = on.split('-').map(Number) as [number, number, number];
  if ([by, bm, bd, oy, om, od].some((n) => !Number.isInteger(n))) {
    throw new RangeError('dates must be YYYY-MM-DD');
  }
  let age = oy - by;
  if (om < bm || (om === bm && od < bd)) age -= 1;
  return age;
}

export interface GoalCaloriesInput {
  tdee: number;
  goal: GoalType;
  ageYears: number;
  /** ИМТ; при недостаточной массе тела дефицит не применяется. */
  bmi?: number | null;
  /**
   * Пользователь сообщил о противопоказаниях (беременность, РПП и т.п.).
   * В этом случае дефицит не применяется автоматически.
   */
  deficitContraindicated?: boolean;
}

export interface GoalCaloriesResult {
  calories: number;
  /** Применённая корректировка относительно TDEE, ккал. */
  adjustmentKcal: number;
  /** Почему корректировка была ограничена (для отображения пользователю). */
  notes: GoalCaloriesNote[];
}

export type GoalCaloriesNote =
  | 'minor_no_deficit_or_surplus'
  | 'underweight_no_deficit'
  | 'deficit_contraindicated'
  | 'estimate_only';

/** Стартовый профицит при наборе массы (в пределах 250–400 ккал). */
export const MUSCLE_GAIN_SURPLUS_KCAL = 300;
/** Стартовый дефицит при снижении жировой массы (в пределах 10–20%). */
export const FAT_LOSS_DEFICIT_RATIO = 0.15;
/** Небольшой дефицит для рекомпозиции. */
export const RECOMP_DEFICIT_RATIO = 0.05;
export const UNDERWEIGHT_BMI = 18.5;

/**
 * Калорийность по цели. Возвращает округлённую до 10 ккал оценку.
 * Для несовершеннолетних взрослые алгоритмы дефицита/профицита не применяются.
 */
export function calculateGoalCalories(input: GoalCaloriesInput): GoalCaloriesResult {
  const { tdee, goal, ageYears, bmi, deficitContraindicated } = input;
  assertPositiveFinite('tdee', tdee);
  const notes: GoalCaloriesNote[] = ['estimate_only'];
  let adjustment = 0;

  if (ageYears < ADULT_AGE) {
    notes.push('minor_no_deficit_or_surplus');
  } else {
    const wantsDeficit = goal === 'fat_loss' || goal === 'recomposition';
    const deficitBlockedByBmi = bmi != null && bmi < UNDERWEIGHT_BMI;
    if (wantsDeficit && deficitBlockedByBmi) notes.push('underweight_no_deficit');
    if (wantsDeficit && deficitContraindicated) notes.push('deficit_contraindicated');
    const deficitAllowed = !deficitBlockedByBmi && !deficitContraindicated;

    switch (goal) {
      case 'muscle_gain':
        adjustment = MUSCLE_GAIN_SURPLUS_KCAL;
        break;
      case 'fat_loss':
        adjustment = deficitAllowed ? -tdee * FAT_LOSS_DEFICIT_RATIO : 0;
        break;
      case 'recomposition':
        adjustment = deficitAllowed ? -tdee * RECOMP_DEFICIT_RATIO : 0;
        break;
      case 'strength':
        // Небольшой профицит поддерживает рост силовых показателей.
        adjustment = 150;
        break;
      case 'maintenance':
      case 'endurance':
      case 'general_health':
        adjustment = 0;
        break;
    }
  }
  const calories = roundTo(tdee + adjustment, 10);
  return { calories, adjustmentKcal: Math.round(calories - tdee), notes };
}

export interface MacroInput {
  calories: number;
  weightKg: number;
  goal: GoalType;
  /** Пользовательская норма белка, г/кг. По умолчанию зависит от цели (1.6–2.2). */
  proteinPerKg?: number;
  /** Пользовательская норма жиров, г/кг. По умолчанию 0.9 г/кг. */
  fatPerKg?: number;
}

export const DEFAULT_PROTEIN_PER_KG: Record<GoalType, number> = {
  muscle_gain: 1.8,
  fat_loss: 2.0,
  recomposition: 2.0,
  maintenance: 1.6,
  strength: 1.8,
  endurance: 1.6,
  general_health: 1.6,
};
export const DEFAULT_FAT_PER_KG = 0.9;
/** Нижняя граница жиров: не меньше 0.6 г/кг и не меньше 20% калорийности. */
export const MIN_FAT_PER_KG = 0.6;
export const MIN_FAT_ENERGY_SHARE = 0.2;

export interface MacroResult {
  proteinG: number;
  fatG: number;
  carbsG: number;
  /** true, если бюджета не хватило и белок/жиры были снижены. */
  constrained: boolean;
}

/**
 * Целевые БЖУ: белок и жиры от массы тела, углеводы — из оставшейся энергии.
 * Если энергии не хватает, сначала жиры снижаются до минимума, затем белок, углеводы = 0.
 */
export function calculateMacros(input: MacroInput): MacroResult {
  const { calories, weightKg, goal } = input;
  assertPositiveFinite('calories', calories);
  assertPositiveFinite('weightKg', weightKg);
  const proteinPerKg = input.proteinPerKg ?? DEFAULT_PROTEIN_PER_KG[goal];
  const fatPerKg = input.fatPerKg ?? DEFAULT_FAT_PER_KG;

  let protein = weightKg * proteinPerKg;
  const minFat = Math.max(
    weightKg * MIN_FAT_PER_KG,
    (calories * MIN_FAT_ENERGY_SHARE) / KCAL_PER_GRAM.fat,
  );
  let fat = Math.max(weightKg * fatPerKg, minFat);
  let constrained = false;

  let remaining = calories - protein * KCAL_PER_GRAM.protein - fat * KCAL_PER_GRAM.fat;
  if (remaining < 0) {
    constrained = true;
    fat = Math.max(minFat, fat + remaining / KCAL_PER_GRAM.fat);
    remaining = calories - protein * KCAL_PER_GRAM.protein - fat * KCAL_PER_GRAM.fat;
    if (remaining < 0) {
      protein = Math.max(0, (calories - fat * KCAL_PER_GRAM.fat) / KCAL_PER_GRAM.protein);
      remaining = 0;
    }
  }
  const carbs = Math.max(0, remaining / KCAL_PER_GRAM.carbs);
  return {
    proteinG: Math.round(protein),
    fatG: Math.round(fat),
    carbsG: Math.round(carbs),
    constrained,
  };
}

/** ИМТ = вес / рост(м)². Ограничения: не учитывает мышечную массу и распределение жира. */
export function calculateBmi(weightKg: number, heightCm: number): number {
  assertPositiveFinite('weightKg', weightKg);
  assertPositiveFinite('heightCm', heightCm);
  const m = heightCm / 100;
  return round(weightKg / (m * m), 1);
}

export type BmiCategory = 'underweight' | 'normal' | 'overweight' | 'obese';

export function bmiCategory(bmi: number): BmiCategory {
  if (bmi < 18.5) return 'underweight';
  if (bmi < 25) return 'normal';
  if (bmi < 30) return 'overweight';
  return 'obese';
}

/** Стартовая цель воды: 30 мл/кг, округление до 50 мл, в пределах 1500–4000 мл. */
export function calculateWaterTargetMl(weightKg: number): number {
  assertPositiveFinite('weightKg', weightKg);
  return Math.min(4000, Math.max(1500, roundTo(weightKg * 30, 50)));
}

export interface InitialPlanInput {
  sex: BmrSex;
  weightKg: number;
  heightCm: number;
  ageYears: number;
  activity: ActivityLevel;
  goal: GoalType;
  deficitContraindicated?: boolean;
}

export interface InitialPlan {
  bmr: number;
  tdee: number;
  bmi: number;
  targets: NutritionTargets;
  notes: GoalCaloriesNote[];
  macrosConstrained: boolean;
}

/** Собирает стартовые рекомендации онбординга. Все значения пользователь может изменить. */
export function buildInitialPlan(input: InitialPlanInput): InitialPlan {
  const bmr = calculateBmr(input);
  const tdee = calculateTdee(bmr, input.activity);
  const bmi = calculateBmi(input.weightKg, input.heightCm);
  const goalCalories = calculateGoalCalories({
    tdee,
    goal: input.goal,
    ageYears: input.ageYears,
    bmi,
    deficitContraindicated: input.deficitContraindicated ?? false,
  });
  const macros = calculateMacros({
    calories: goalCalories.calories,
    weightKg: input.weightKg,
    goal: input.goal,
  });
  return {
    bmr: Math.round(bmr),
    tdee: Math.round(tdee),
    bmi,
    targets: {
      calories: goalCalories.calories,
      proteinG: macros.proteinG,
      fatG: macros.fatG,
      carbsG: macros.carbsG,
      waterMl: calculateWaterTargetMl(input.weightKg),
    },
    notes: goalCalories.notes,
    macrosConstrained: macros.constrained,
  };
}

export function round(value: number, digits = 0): number {
  const f = 10 ** digits;
  return Math.round((value + Number.EPSILON) * f) / f;
}

export function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}
