import { describe, expect, it } from 'vitest';
import {
  UnitConversionError,
  energyFromMacros,
  isEnergyConsistent,
  recipeNutritionPer100g,
  scaleNutrientsPer100,
  sumNutrients,
  toBaseAmount,
} from '../src';

describe('portion scaling', () => {
  it('value = per100 × grams / 100', () => {
    const r = scaleNutrientsPer100({ calories: 165, proteinG: 31, fatG: 3.6, carbsG: 0 }, 150);
    expect(r).toEqual({ calories: 248, proteinG: 46.5, fatG: 5.4, carbsG: 0 });
  });
  it('keeps unknown values as null instead of zero', () => {
    const r = scaleNutrientsPer100(
      { calories: 100, proteinG: null, fatG: 1, carbsG: 20, fiberG: null },
      50,
    );
    expect(r.proteinG).toBeNull();
    expect(r.fiberG).toBeNull();
    expect(r.calories).toBe(50);
  });
  it('rejects negative amounts', () => {
    expect(() =>
      scaleNutrientsPer100({ calories: 1, proteinG: 1, fatG: 1, carbsG: 1 }, -1),
    ).toThrow(RangeError);
  });
});

describe('sum', () => {
  it('flags partial sums when some values are missing', () => {
    const { total, partial } = sumNutrients([
      { calories: 100, proteinG: 10, fatG: null, carbsG: 5 },
      { calories: 50, proteinG: 2, fatG: 1, carbsG: 5 },
    ]);
    expect(total).toEqual({ calories: 150, proteinG: 12, fatG: 1, carbsG: 10 });
    expect(partial.fatG).toBe(true);
    expect(partial.calories).toBeUndefined();
  });
  it('returns null when nothing is known', () => {
    expect(
      sumNutrients([{ calories: null, proteinG: null, fatG: null, carbsG: null }]).total.calories,
    ).toBeNull();
  });
});

describe('food units', () => {
  it('converts servings using serving size', () => {
    expect(toBaseAmount({ amount: 2, unit: 'serving', servingSize: 30 }, 'g')).toBe(60);
  });
  it('refuses to equate grams and millilitres without density', () => {
    expect(() => toBaseAmount({ amount: 200, unit: 'ml' }, 'g')).toThrow(UnitConversionError);
  });
  it('uses density when known', () => {
    expect(toBaseAmount({ amount: 200, unit: 'ml', densityGPerMl: 1.03 }, 'g')).toBeCloseTo(206, 6);
    expect(toBaseAmount({ amount: 206, unit: 'g', densityGPerMl: 1.03 }, 'ml')).toBeCloseTo(200, 6);
  });
  it('rejects unknown serving size', () => {
    expect(() => toBaseAmount({ amount: 1, unit: 'serving' }, 'g')).toThrow(UnitConversionError);
  });
});

describe('recipe', () => {
  it('uses cooked yield for per-100 g values', () => {
    // 100 g dry rice (350 kcal) cooked into 300 g
    const r = recipeNutritionPer100g(
      [{ per100g: { calories: 350, proteinG: 7, fatG: 1, carbsG: 78 }, grams: 100 }],
      300,
    );
    expect(r.calories).toBe(117);
    expect(r.proteinG).toBe(2.3);
  });
});

describe('energy consistency', () => {
  it('4/4/9 kcal per gram with tolerance for label rounding', () => {
    expect(energyFromMacros(10, 10, 10)).toBe(170);
    expect(isEnergyConsistent({ calories: 175, proteinG: 10, fatG: 10, carbsG: 10 })).toBe(true);
    expect(isEnergyConsistent({ calories: 400, proteinG: 10, fatG: 10, carbsG: 10 })).toBe(false);
    expect(isEnergyConsistent({ calories: 400, proteinG: null, fatG: 10, carbsG: 10 })).toBeNull();
  });
});
