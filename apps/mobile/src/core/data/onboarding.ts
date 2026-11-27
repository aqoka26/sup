import {
  ADULT_AGE,
  ageFromBirthDate,
  buildInitialPlan,
  toLocalDate,
  type InitialPlan,
} from '@volt/calculations';
import type {
  ActivityLevel,
  BmrSex,
  ExperienceLevel,
  GoalType,
  NutritionTargets,
  TrainingLocation,
  UnitSystem,
} from '@volt/types';
import type { ActionContext } from './actions';

/** Минимальный возраст для использования приложения (приложение для взрослых, подростки — с ограничениями). */
export const MIN_AGE = 14;
export const MAX_AGE = 100;

export interface OnboardingAnswers {
  displayName: string;
  birthDate: string;
  sex: BmrSex;
  heightCm: number;
  weightKg: number;
  targetWeightKg: number | null;
  activity: ActivityLevel;
  experience: ExperienceLevel;
  goal: GoalType;
  location: TrainingLocation;
  equipment: string[];
  daysPerWeek: number;
  sessionDurationMin: number;
  foodPreferences: string[];
  allergies: string[];
  dietaryRestrictions: string[];
  injuries: string[];
  sleepTargetHours: number | null;
  unitSystem: UnitSystem;
  /** Есть медицинские противопоказания к дефициту калорий (со слов пользователя). */
  deficitContraindicated: boolean;
}

export type OnboardingError =
  | 'NAME_REQUIRED'
  | 'BIRTH_DATE_INVALID'
  | 'TOO_YOUNG'
  | 'AGE_OUT_OF_RANGE'
  | 'HEIGHT_OUT_OF_RANGE'
  | 'WEIGHT_OUT_OF_RANGE'
  | 'TARGET_WEIGHT_OUT_OF_RANGE';

export const ONBOARDING_ERROR_TEXT: Record<OnboardingError, string> = {
  NAME_REQUIRED: 'Укажи имя или псевдоним',
  BIRTH_DATE_INVALID: 'Дата рождения в формате ГГГГ-ММ-ДД',
  TOO_YOUNG: `Приложение доступно с ${MIN_AGE} лет`,
  AGE_OUT_OF_RANGE: 'Проверь дату рождения',
  HEIGHT_OUT_OF_RANGE: 'Рост от 100 до 250 см',
  WEIGHT_OUT_OF_RANGE: 'Вес от 25 до 350 кг',
  TARGET_WEIGHT_OUT_OF_RANGE: 'Желаемый вес от 25 до 350 кг',
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateBody(
  a: Pick<
    OnboardingAnswers,
    'displayName' | 'birthDate' | 'heightCm' | 'weightKg' | 'targetWeightKg'
  >,
  today: string,
): OnboardingError[] {
  const errors: OnboardingError[] = [];
  if (!a.displayName.trim()) errors.push('NAME_REQUIRED');
  if (!DATE_RE.test(a.birthDate) || Number.isNaN(Date.parse(`${a.birthDate}T00:00:00Z`))) {
    errors.push('BIRTH_DATE_INVALID');
  } else {
    const age = ageFromBirthDate(a.birthDate, today);
    if (age < MIN_AGE && age >= 0) errors.push('TOO_YOUNG');
    else if (age < 0 || age > MAX_AGE) errors.push('AGE_OUT_OF_RANGE');
  }
  if (!(a.heightCm >= 100 && a.heightCm <= 250)) errors.push('HEIGHT_OUT_OF_RANGE');
  if (!(a.weightKg >= 25 && a.weightKg <= 350)) errors.push('WEIGHT_OUT_OF_RANGE');
  if (a.targetWeightKg !== null && !(a.targetWeightKg >= 25 && a.targetWeightKg <= 350))
    errors.push('TARGET_WEIGHT_OUT_OF_RANGE');
  return errors;
}

export function isMinor(birthDate: string, today: string): boolean {
  return ageFromBirthDate(birthDate, today) < ADULT_AGE;
}

/** Стартовый план по анкете — детерминированный расчёт из @volt/calculations. */
export function planFromAnswers(a: OnboardingAnswers, today: string): InitialPlan {
  return buildInitialPlan({
    sex: a.sex,
    weightKg: a.weightKg,
    heightCm: a.heightCm,
    ageYears: ageFromBirthDate(a.birthDate, today),
    activity: a.activity,
    goal: a.goal,
    deficitContraindicated: a.deficitContraindicated,
  });
}

/**
 * Сохраняет анкету: профиль, новая активная цель (прежние деактивируются) и первый замер веса.
 * `targets` — итоговые нормы после правок пользователя; если они отличаются от расчётных,
 * цель помечается как ручная.
 */
export async function completeOnboarding(
  ctx: ActionContext,
  profileId: string,
  answers: OnboardingAnswers,
  targets: NutritionTargets,
  plan: InitialPlan,
): Promise<{ goalId: string; measurementId: string }> {
  const at = ctx.now();
  const nowIso = at.toISOString();
  const goalId = ctx.newId();
  const measurementId = ctx.newId();
  const manualCalories =
    targets.calories !== plan.targets.calories ||
    targets.proteinG !== plan.targets.proteinG ||
    targets.fatG !== plan.targets.fatG ||
    targets.carbsG !== plan.targets.carbsG;

  await ctx.store.write(async (w) => {
    await w.patch('profiles', profileId, {
      displayName: answers.displayName.trim(),
      birthDate: answers.birthDate,
      bmrSex: answers.sex,
      heightCm: answers.heightCm,
      currentWeightKg: answers.weightKg,
      targetWeightKg: answers.targetWeightKg,
      activityLevel: answers.activity,
      experienceLevel: answers.experience,
      trainingLocation: answers.location,
      trainingDaysPerWeek: answers.daysPerWeek,
      sessionDurationMin: answers.sessionDurationMin,
      equipment: answers.equipment,
      foodPreferences: answers.foodPreferences,
      allergies: answers.allergies,
      dietaryRestrictions: answers.dietaryRestrictions,
      injuries: answers.injuries,
      sleepTargetHours: answers.sleepTargetHours,
      unitSystem: answers.unitSystem,
      timezone: ctx.timeZone,
      onboardingCompletedAt: nowIso,
    });

    const active = await w.tx.all<{ id: string }>(
      'SELECT id FROM user_goals WHERE is_active = 1 AND deleted_at IS NULL',
    );
    for (const g of active) await w.patch('user_goals', g.id, { isActive: false });

    await w.save('user_goals', goalId, {
      goalType: answers.goal,
      calories: targets.calories,
      proteinG: targets.proteinG,
      fatG: targets.fatG,
      carbsG: targets.carbsG,
      waterMl: targets.waterMl,
      manualCalories,
      isActive: true,
      startedAt: nowIso,
    });

    await w.save('body_measurements', measurementId, {
      localDate: toLocalDate(at, ctx.timeZone),
      measuredAt: nowIso,
      note: null,
      source: 'manual',
      values: [{ metric: 'weight', side: 'none', value: answers.weightKg, unit: 'kg' }],
    });
  });
  return { goalId, measurementId };
}
