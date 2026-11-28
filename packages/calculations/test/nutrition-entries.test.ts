import { describe, expect, it } from 'vitest';
import type { NutrientsFull } from '@volt/types';
import { nutrientsForAmount, recipeNutrition, UnitConversionError } from '../src';

const full = (n: Partial<NutrientsFull>): NutrientsFull => ({
  calories: null,
  proteinG: null,
  fatG: null,
  carbsG: null,
  fiberG: null,
  sugarG: null,
  saltG: null,
  saturatedFatG: null,
  ...n,
});

const oats = {
  per100: full({ calories: 379, proteinG: 13.2, fatG: 6.5, carbsG: 67.7, fiberG: 10.1 }),
  baseUnit: 'g' as const,
  servingSize: 50,
};
const milk = {
  per100: full({ calories: 52, proteinG: 2.8, fatG: 2.5, carbsG: 4.7 }),
  baseUnit: 'g' as const,
  densityGPerMl: 1.03,
};

describe('nutrientsForAmount', () => {
  it('scales grams and servings, keeping unknown values null', () => {
    expect(nutrientsForAmount(oats, 80, 'g').nutrients).toMatchObject({
      calories: 303,
      proteinG: 10.6,
      sugarG: null,
    });
    const serving = nutrientsForAmount(oats, 2, 'serving');
    expect(serving.baseAmount).toBe(100);
    expect(serving.nutrients.calories).toBe(379);
  });

  it('converts millilitres via density and refuses without it', () => {
    const r = nutrientsForAmount(milk, 250, 'ml');
    expect(r.baseAmount).toBeCloseTo(257.5);
    expect(r.nutrients.calories).toBe(134);
    expect(() => nutrientsForAmount(oats, 100, 'ml')).toThrow(UnitConversionError);
    expect(() => nutrientsForAmount(milk, 1, 'serving')).toThrow(UnitConversionError);
  });
});

describe('recipeNutrition', () => {
  const products = new Map<string, { per100: NutrientsFull }>([
    ['oats', oats],
    ['milk', milk],
    ['water', { per100: full({ calories: 0, proteinG: 0, fatG: 0, carbsG: 0, fiberG: 0 }) }],
  ]);

  it('uses the cooked yield for per-100 g values and splits by servings', () => {
    const r = recipeNutrition(
      {
        servings: 2,
        cookedYieldG: 500,
        ingredients: [
          { productId: 'oats', grams: 100 },
          { productId: 'milk', grams: 200 },
          { productId: 'water', grams: 250 },
        ],
      },
      products,
    );
    expect(r.total.calories).toBe(483);
    expect(r.yieldG).toBe(500);
    expect(r.servingG).toBe(250);
    expect(r.per100g.calories).toBe(96.6);
    expect(r.perServing.calories).toBe(242);
    expect(r.perServing.proteinG).toBeCloseTo(9.4, 1);
    // У молока клетчатка неизвестна → у блюда тоже.
    expect(r.total.fiberG).toBeNull();
    expect(r.missingProductIds).toEqual([]);
  });

  it('falls back to the raw mass and reports missing products', () => {
    const r = recipeNutrition(
      {
        servings: 1,
        cookedYieldG: null,
        ingredients: [
          { productId: 'oats', grams: 50 },
          { productId: 'nope', grams: 50 },
          { productId: 'milk', grams: 10, optional: true },
        ],
      },
      products,
    );
    expect(r.yieldG).toBe(100);
    expect(r.total.calories).toBeNull();
    expect(r.missingProductIds).toEqual(['nope']);
  });
});
