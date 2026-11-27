import { describe, expect, it } from 'vitest';
import {
  ageFromBirthDate,
  bmiCategory,
  buildInitialPlan,
  calculateBmi,
  calculateBmr,
  calculateGoalCalories,
  calculateMacros,
  calculateTdee,
  calculateWaterTargetMl,
} from '../src';

describe('BMR (Mifflin–St Jeor)', () => {
  it('male: 10·80 + 6.25·180 − 5·30 + 5 = 1780', () => {
    expect(calculateBmr({ sex: 'male', weightKg: 80, heightCm: 180, ageYears: 30 })).toBe(1780);
  });
  it('female: 10·60 + 6.25·165 − 5·25 − 161 = 1345.25', () => {
    expect(calculateBmr({ sex: 'female', weightKg: 60, heightCm: 165, ageYears: 25 })).toBeCloseTo(
      1345.25,
      5,
    );
  });
  it('rejects non-positive inputs', () => {
    expect(() => calculateBmr({ sex: 'male', weightKg: 0, heightCm: 180, ageYears: 30 })).toThrow(
      RangeError,
    );
    expect(() =>
      calculateBmr({ sex: 'male', weightKg: 80, heightCm: Number.NaN, ageYears: 30 }),
    ).toThrow(RangeError);
  });
});

describe('TDEE', () => {
  it.each([
    ['minimal', 1.2],
    ['light', 1.375],
    ['moderate', 1.55],
    ['high', 1.725],
    ['very_high', 1.9],
  ] as const)('%s multiplies by %f', (level, k) => {
    expect(calculateTdee(1780, level)).toBeCloseTo(1780 * k, 6);
  });
});

describe('age', () => {
  it('counts full years, birthday not yet reached', () => {
    expect(ageFromBirthDate('1996-12-01', '2026-11-27')).toBe(29);
    expect(ageFromBirthDate('1996-11-27', '2026-11-27')).toBe(30);
  });
});

describe('goal calories', () => {
  it('muscle gain adds a moderate surplus within 250–400 kcal', () => {
    const r = calculateGoalCalories({ tdee: 2500, goal: 'muscle_gain', ageYears: 30 });
    expect(r.adjustmentKcal).toBeGreaterThanOrEqual(250);
    expect(r.adjustmentKcal).toBeLessThanOrEqual(400);
  });
  it('fat loss applies a 10–20% deficit', () => {
    const r = calculateGoalCalories({ tdee: 2500, goal: 'fat_loss', ageYears: 30, bmi: 26 });
    const ratio = -r.adjustmentKcal / 2500;
    expect(ratio).toBeGreaterThanOrEqual(0.1);
    expect(ratio).toBeLessThanOrEqual(0.2);
  });
  it('maintenance equals TDEE (rounded to 10)', () => {
    expect(calculateGoalCalories({ tdee: 2504, goal: 'maintenance', ageYears: 30 }).calories).toBe(
      2500,
    );
  });
  it('does not apply a deficit to minors', () => {
    const r = calculateGoalCalories({ tdee: 2200, goal: 'fat_loss', ageYears: 16 });
    expect(r.adjustmentKcal).toBe(0);
    expect(r.notes).toContain('minor_no_deficit_or_surplus');
  });
  it('does not apply a deficit when underweight or contraindicated', () => {
    expect(
      calculateGoalCalories({ tdee: 2000, goal: 'fat_loss', ageYears: 30, bmi: 17.9 }).notes,
    ).toContain('underweight_no_deficit');
    const r = calculateGoalCalories({
      tdee: 2000,
      goal: 'fat_loss',
      ageYears: 30,
      bmi: 22,
      deficitContraindicated: true,
    });
    expect(r.adjustmentKcal).toBe(0);
    expect(r.notes).toContain('deficit_contraindicated');
  });
});

describe('macros', () => {
  it('protein and fat from bodyweight, carbs from remaining energy', () => {
    const m = calculateMacros({ calories: 2800, weightKg: 80, goal: 'muscle_gain' });
    expect(m.proteinG).toBe(144); // 1.8 g/kg
    expect(m.fatG).toBe(72); // 0.9 g/kg (≥ 20% of energy = 62 g)
    // (2800 − 144·4 − 72·9) / 4 = 394
    expect(m.carbsG).toBe(394);
    expect(m.constrained).toBe(false);
    expect(m.proteinG).toBeGreaterThanOrEqual(80 * 1.6);
    expect(m.proteinG).toBeLessThanOrEqual(80 * 2.2);
  });
  it('energy roughly matches target', () => {
    const m = calculateMacros({ calories: 2100, weightKg: 70, goal: 'fat_loss' });
    expect(Math.abs(m.proteinG * 4 + m.fatG * 9 + m.carbsG * 4 - 2100)).toBeLessThan(15);
  });
  it('never sets fat below the floor even when energy is tight', () => {
    const m = calculateMacros({ calories: 1200, weightKg: 120, goal: 'fat_loss' });
    expect(m.constrained).toBe(true);
    expect(m.fatG).toBeGreaterThanOrEqual(Math.round(120 * 0.6));
    expect(m.carbsG).toBe(0);
  });
});

describe('BMI', () => {
  it('80 kg / 1.80² = 24.7', () => {
    expect(calculateBmi(80, 180)).toBe(24.7);
    expect(bmiCategory(24.7)).toBe('normal');
    expect(bmiCategory(17)).toBe('underweight');
  });
});

describe('initial plan', () => {
  it('builds editable starting targets', () => {
    const p = buildInitialPlan({
      sex: 'male',
      weightKg: 80,
      heightCm: 180,
      ageYears: 30,
      activity: 'moderate',
      goal: 'muscle_gain',
    });
    expect(p.bmr).toBe(1780);
    expect(p.tdee).toBe(2759);
    expect(p.targets.calories).toBe(3060);
    expect(p.targets.waterMl).toBe(calculateWaterTargetMl(80));
    expect(p.notes).toContain('estimate_only');
  });
  it('water target is bounded', () => {
    expect(calculateWaterTargetMl(40)).toBe(1500);
    expect(calculateWaterTargetMl(200)).toBe(4000);
  });
});
