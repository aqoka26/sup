/** BMR / TDEE / macro math. No imports, unit-tested with plain Node. */

export type Sex = 'male' | 'female';
export type Goal = 'bulk' | 'cut' | 'recomp';
export type Activity = 'sedentary' | 'light' | 'moderate' | 'active' | 'very_active';

export interface Macros {
  calories: number;
  protein: number;
  fats: number;
  carbs: number;
}

export const ACTIVITY_FACTORS: Record<Activity, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};

export const ACTIVITY_LABELS: Record<Activity, string> = {
  sedentary: 'Сидячий образ жизни',
  light: '1–3 тренировки в неделю',
  moderate: '3–5 тренировок в неделю',
  active: '6–7 тренировок в неделю',
  very_active: 'Физическая работа + спорт',
};

export const GOAL_LABELS: Record<Goal, string> = {
  bulk: 'Набор массы',
  cut: 'Сушка',
  recomp: 'Рекомпозиция',
};

/** Mifflin–St Jeor. */
export function bmr(sex: Sex, weightKg: number, heightCm: number, age: number): number {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  return Math.round(sex === 'male' ? base + 5 : base - 161);
}

export function tdee(bmrValue: number, activity: Activity): number {
  return Math.round(bmrValue * ACTIVITY_FACTORS[activity]);
}

/**
 * Daily targets.
 * - cut: −17.5% (middle of the 15–20% window), protein 2.0 g/kg
 * - bulk: +300 kcal (inside the +250–400 window), protein 1.8 g/kg
 * - recomp: maintenance, protein 2.0 g/kg
 * Fats 0.9 g/kg (min 20% kcal), carbs fill the rest.
 */
export function targetMacros(tdeeValue: number, weightKg: number, goal: Goal): Macros {
  const calories = Math.round(
    goal === 'cut' ? tdeeValue * 0.825 : goal === 'bulk' ? tdeeValue + 300 : tdeeValue,
  );
  const protein = Math.round(weightKg * (goal === 'bulk' ? 1.8 : 2.0));
  const fats = Math.round(Math.max(weightKg * 0.9, (calories * 0.2) / 9));
  const carbs = Math.max(0, Math.round((calories - protein * 4 - fats * 9) / 4));
  return { calories, protein, fats, carbs };
}

export function bmi(weightKg: number, heightCm: number): number {
  const m = heightCm / 100;
  return m > 0 ? Math.round((weightKg / (m * m)) * 10) / 10 : 0;
}

export function bmiLabel(value: number): string {
  if (value < 18.5) return 'Дефицит массы';
  if (value < 25) return 'Норма';
  if (value < 30) return 'Избыточная масса';
  return 'Ожирение';
}

/** Scale per-100g values to a portion. */
export function scaleMacros(per100g: Macros, grams: number): Macros {
  // v * grams / 100, rounded to 0.1 — computed as (v * grams) / 10 to avoid float drift.
  const r = (v: number) => Math.round((v * grams) / 10 + 1e-9) / 10;
  return { calories: Math.round((per100g.calories * grams) / 100 + 1e-9), protein: r(per100g.protein), fats: r(per100g.fats), carbs: r(per100g.carbs) };
}

export function sumMacros(items: Macros[]): Macros {
  const total = items.reduce(
    (acc, m) => ({
      calories: acc.calories + m.calories,
      protein: acc.protein + m.protein,
      fats: acc.fats + m.fats,
      carbs: acc.carbs + m.carbs,
    }),
    { calories: 0, protein: 0, fats: 0, carbs: 0 },
  );
  const r = (v: number) => Math.round(v * 10) / 10;
  return { calories: Math.round(total.calories), protein: r(total.protein), fats: r(total.fats), carbs: r(total.carbs) };
}

/** Epley 1RM estimate. */
export function estimateOneRm(weightKg: number, reps: number): number {
  if (reps <= 0 || weightKg <= 0) return 0;
  if (reps === 1) return weightKg;
  return Math.round(weightKg * (1 + reps / 30) * 10) / 10;
}

export function tonnage(sets: { weight: number; reps: number; done: boolean }[]): number {
  return Math.round(sets.reduce((s, x) => (x.done ? s + x.weight * x.reps : s), 0));
}

export function ageFromBirthYear(birthYear: number, now = new Date()): number {
  return now.getFullYear() - birthYear;
}
