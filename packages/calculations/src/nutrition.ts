import type { FoodUnit, Nutrients, NutrientsFull } from '@volt/types';
import { round } from './energy';

type NutrientKey = keyof Nutrients;
const NUTRIENT_KEYS: readonly NutrientKey[] = [
  'calories',
  'proteinG',
  'fatG',
  'carbsG',
  'fiberG',
  'sugarG',
  'saltG',
  'saturatedFatG',
];

/**
 * Пересчёт порции: значение_порции = значение_на_100 × масса / 100.
 * Отсутствующие значения (null/undefined) остаются null — их нельзя заменять нулём.
 */
export function scaleNutrientsPer100(per100: Nutrients, amount: number): Nutrients {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new RangeError(`amount must be a non-negative finite number, got ${amount}`);
  }
  const out: Nutrients = { calories: null, proteinG: null, fatG: null, carbsG: null };
  for (const key of NUTRIENT_KEYS) {
    const v = per100[key];
    if (v === undefined) continue;
    out[key] = v === null ? null : round((v * amount) / 100, key === 'calories' ? 0 : 1);
  }
  return out;
}

/**
 * Суммирует нутриенты. Если хотя бы у одной записи значение неизвестно,
 * сумма помечается как частичная (`partial[key] = true`), а известные значения складываются.
 */
export function sumNutrients(items: readonly Nutrients[]): {
  total: Nutrients;
  partial: Partial<Record<NutrientKey, boolean>>;
} {
  const total: Nutrients = { calories: null, proteinG: null, fatG: null, carbsG: null };
  const partial: Partial<Record<NutrientKey, boolean>> = {};
  for (const key of NUTRIENT_KEYS) {
    let sum: number | null = null;
    let missing = 0;
    for (const item of items) {
      const v = item[key];
      if (v == null) {
        missing += 1;
        continue;
      }
      sum = (sum ?? 0) + v;
    }
    if (sum !== null) {
      total[key] = round(sum, key === 'calories' ? 0 : 1);
      if (missing > 0) partial[key] = true;
    }
  }
  return { total, partial };
}

export interface FoodAmountInput {
  amount: number;
  unit: FoodUnit;
  /** Масса или объём одной порции в базовой единице продукта. */
  servingSize?: number | null;
  /** Плотность, г/мл. Без неё граммы и миллилитры не взаимозаменяемы. */
  densityGPerMl?: number | null;
}

export class UnitConversionError extends Error {
  constructor(
    public readonly code: 'serving_size_unknown' | 'density_unknown',
    message: string,
  ) {
    super(message);
    this.name = 'UnitConversionError';
  }
}

/**
 * Переводит количество в базовую единицу продукта (`base`: 'g' или 'ml'),
 * чтобы применить значения «на 100 г» или «на 100 мл».
 */
export function toBaseAmount(input: FoodAmountInput, base: 'g' | 'ml'): number {
  const { amount, unit } = input;
  if (!Number.isFinite(amount) || amount < 0) throw new RangeError('amount must be >= 0');
  if (unit === 'serving') {
    if (!input.servingSize || input.servingSize <= 0) {
      throw new UnitConversionError('serving_size_unknown', 'Размер порции неизвестен');
    }
    return amount * input.servingSize;
  }
  if (unit === base) return amount;
  const density = input.densityGPerMl;
  if (!density || density <= 0) {
    throw new UnitConversionError(
      'density_unknown',
      'Нельзя перевести граммы в миллилитры без плотности',
    );
  }
  // unit !== base: g→ml делим на плотность, ml→g умножаем
  return unit === 'ml' ? amount * density : amount / density;
}

/**
 * Пищевая ценность рецепта на 100 г готового блюда с учётом выхода (уварка/ужарка).
 * Если выход не указан, используется сумма масс ингредиентов.
 */
export function recipeNutritionPer100g(
  ingredients: readonly { per100g: Nutrients; grams: number }[],
  cookedYieldGrams?: number | null,
): Nutrients {
  const parts = ingredients.map((i) => scaleNutrientsPer100(i.per100g, i.grams));
  const { total } = sumNutrients(parts);
  const rawMass = ingredients.reduce((s, i) => s + i.grams, 0);
  const mass = cookedYieldGrams && cookedYieldGrams > 0 ? cookedYieldGrams : rawMass;
  if (mass <= 0) return { calories: null, proteinG: null, fatG: null, carbsG: null };
  return scaleNutrientsPer100(total, (100 / mass) * 100);
}

/** Энергия из БЖУ (4/4/9) — для проверки согласованности этикетки, не для замены. */
export function energyFromMacros(proteinG: number, fatG: number, carbsG: number): number {
  return Math.round(proteinG * 4 + carbsG * 4 + fatG * 9);
}

/**
 * Проверка согласованности калорийности с БЖУ. Маркировка округляется и может
 * учитывать клетчатку/полиолы, поэтому допускается расхождение (по умолчанию 20% или 20 ккал).
 */
export function isEnergyConsistent(n: Nutrients, tolerance = 0.2): boolean | null {
  if (n.calories == null || n.proteinG == null || n.fatG == null || n.carbsG == null) return null;
  const computed = energyFromMacros(n.proteinG, n.fatG, n.carbsG);
  const diff = Math.abs(computed - n.calories);
  return diff <= Math.max(20, n.calories * tolerance);
}

const FULL_EMPTY: NutrientsFull = {
  calories: null,
  proteinG: null,
  fatG: null,
  carbsG: null,
  fiberG: null,
  sugarG: null,
  saltG: null,
  saturatedFatG: null,
};

function toFull(n: Nutrients): NutrientsFull {
  return {
    calories: n.calories,
    proteinG: n.proteinG,
    fatG: n.fatG,
    carbsG: n.carbsG,
    fiberG: n.fiberG ?? null,
    sugarG: n.sugarG ?? null,
    saltG: n.saltG ?? null,
    saturatedFatG: n.saturatedFatG ?? null,
  };
}

export interface ProductAmountSource {
  per100: NutrientsFull;
  baseUnit: 'g' | 'ml';
  servingSize?: number | null;
  densityGPerMl?: number | null;
}

/**
 * Пищевая ценность записи дневника: количество в г/мл/порциях → база продукта → значения.
 * Бросает UnitConversionError, если перевод невозможен (нет размера порции или плотности).
 */
export function nutrientsForAmount(
  product: ProductAmountSource,
  amount: number,
  unit: FoodUnit,
): { baseAmount: number; nutrients: NutrientsFull } {
  const baseAmount = toBaseAmount(
    {
      amount,
      unit,
      servingSize: product.servingSize ?? null,
      densityGPerMl: product.densityGPerMl ?? null,
    },
    product.baseUnit,
  );
  return { baseAmount, nutrients: toFull(scaleNutrientsPer100(product.per100, baseAmount)) };
}

export interface RecipeNutritionInput {
  servings: number;
  cookedYieldG: number | null;
  ingredients: readonly { productId: string | null; grams: number; optional?: boolean }[];
}

export interface RecipeNutrition {
  /** Масса готового блюда (указанный выход или сумма масс ингредиентов). */
  yieldG: number;
  servingG: number;
  per100g: NutrientsFull;
  perServing: NutrientsFull;
  total: NutrientsFull;
  /** Ингредиенты, для которых нет данных о продукте: значения неполные. */
  missingProductIds: string[];
}

/** Пищевая ценность рецепта на 100 г, на порцию и всего — из ингредиентов и выхода. */
export function recipeNutrition(
  recipe: RecipeNutritionInput,
  products: ReadonlyMap<string, { per100: NutrientsFull }>,
  options: { includeOptional?: boolean } = {},
): RecipeNutrition {
  const used = recipe.ingredients.filter((i) => options.includeOptional || !i.optional);
  const missing: string[] = [];
  const parts: Nutrients[] = [];
  for (const i of used) {
    const p = i.productId ? products.get(i.productId) : undefined;
    if (!p) {
      missing.push(i.productId ?? '');
      parts.push(FULL_EMPTY);
      continue;
    }
    parts.push(scaleNutrientsPer100(p.per100, i.grams));
  }
  const { total, partial } = sumNutrients(parts);
  const totalFull = toFull(total);
  // Частичная сумма по нутриенту (у части ингредиентов значение неизвестно) — неизвестна целиком.
  for (const key of Object.keys(partial) as (keyof NutrientsFull)[]) totalFull[key] = null;
  const rawMass = used.reduce((s, i) => s + i.grams, 0);
  const yieldG = recipe.cookedYieldG && recipe.cookedYieldG > 0 ? recipe.cookedYieldG : rawMass;
  const servings = Math.max(1, recipe.servings);
  // На 100 г — с точностью 0,01, чтобы порция, посчитанная от 100 г, совпадала с perServing.
  const per100g: NutrientsFull = { ...FULL_EMPTY };
  if (yieldG > 0)
    for (const key of Object.keys(per100g) as (keyof NutrientsFull)[]) {
      const v = totalFull[key];
      per100g[key] = v === null ? null : Math.round(((v * 100) / yieldG) * 100) / 100;
    }
  return {
    yieldG,
    servingG: round(yieldG / servings, 0),
    per100g,
    perServing: toFull(scaleNutrientsPer100(totalFull, 100 / servings)),
    total: totalFull,
    missingProductIds: missing,
  };
}
