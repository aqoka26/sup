import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { FoodProduct, NutrientsFull, NutritionCatalog } from '@volt/types';
import { ApiClient } from '../src/core/api/client';
import type { ActionContext } from '../src/core/data/actions';
import { getDayNutrition } from '../src/core/data/queries';
import {
  lookupScannedCode,
  lookupTypedBarcode,
  saveUserProduct,
} from '../src/core/nutrition/barcode';
import {
  getFoodItem,
  getMealTypes,
  getRecipe,
  listFavoriteFoods,
  listRecipes,
  saveNutritionCatalog,
  searchFoods,
  setFoodFavorite,
} from '../src/core/nutrition/catalog';
import {
  copyDay,
  copyEntry,
  deleteEntry,
  groupByMeal,
  listDayEntries,
  listSavedMeals,
  logFood,
  logSavedMeal,
  moveEntry,
  quickAdd,
  recentFoods,
  saveMealFromEntries,
  totalsOf,
  unitsFor,
  updateEntryAmount,
  weekSummary,
} from '../src/core/nutrition/diary';
import { SyncEngine } from '../src/core/sync/engine';
import { FakeSyncServer } from './fake-server';
import { setupStore } from './helpers';

const n = (v: Partial<NutrientsFull>): NutrientsFull => ({
  calories: null,
  proteinG: null,
  fatG: null,
  carbsG: null,
  fiberG: null,
  sugarG: null,
  saltG: null,
  saturatedFatG: null,
  ...v,
});

const product = (p: Partial<FoodProduct> & { id: string; name: string }): FoodProduct => ({
  nameEn: null,
  brand: null,
  category: 'grains',
  source: 'catalog',
  sourceRef: null,
  sourceLicense: null,
  baseUnit: 'g',
  servingSize: null,
  servingLabel: null,
  packageSize: null,
  densityGPerMl: null,
  per100: n({}),
  allergens: [],
  ingredientsText: null,
  imageUrl: null,
  barcodes: [],
  fetchedAt: null,
  updatedAt: '2026-11-27T00:00:00.000Z',
  ...p,
});

const oats = product({
  id: 'p_oats_rolled',
  name: 'Овсяные хлопья',
  nameEn: 'Rolled oats',
  servingSize: 50,
  per100: n({ calories: 379, proteinG: 13.2, fatG: 6.5, carbsG: 67.7, fiberG: 10.1 }),
  allergens: ['gluten'],
});
const milk = product({
  id: 'p_milk_2_5',
  name: 'Молоко 2,5%',
  category: 'dairy',
  densityGPerMl: 1.03,
  servingSize: 250,
  per100: n({ calories: 52, proteinG: 2.8, fatG: 2.5, carbsG: 4.7, sugarG: 4.7 }),
  allergens: ['milk'],
});
const water = product({
  id: 'p_water',
  name: 'Вода',
  category: 'drinks',
  per100: n({ calories: 0, proteinG: 0, fatG: 0, carbsG: 0, fiberG: 0 }),
});
const buckwheat = product({
  id: 'p_buckwheat_cooked',
  name: 'Гречка варёная',
  servingSize: 150,
  per100: n({ calories: 92, proteinG: 3.4, fatG: 0.6, carbsG: 19.9 }),
  barcodes: ['04600000000008'],
});

const catalog: NutritionCatalog = {
  version: 'v1',
  mealTypes: [
    { id: 'meal-lunch', code: 'lunch', name: 'Обед', sortOrder: 2 },
    { id: 'meal-breakfast', code: 'breakfast', name: 'Завтрак', sortOrder: 1 },
  ],
  products: [oats, milk, water, buckwheat],
  recipes: [
    {
      id: 'rcp_oatmeal',
      title: 'Овсянка на молоке',
      description: null,
      prepTimeMin: 10,
      difficulty: 'easy',
      servings: 2,
      cookedYieldG: 500,
      steps: ['Свари'],
      substitutions: [],
      tags: ['breakfast', 'quick', 'vegetarian'],
      allergens: ['gluten', 'milk'],
      ingredients: [
        { productId: 'p_oats_rolled', name: 'Овсяные хлопья', grams: 100, optional: false },
        { productId: 'p_milk_2_5', name: 'Молоко 2,5%', grams: 200, optional: false },
        { productId: 'p_water', name: 'Вода', grams: 250, optional: false },
      ],
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
  ],
};

async function setup() {
  const s = await setupStore();
  const ctx: ActionContext = {
    store: s.store,
    newId: randomUUID,
    now: s.clock.now,
    timeZone: 'UTC',
  };
  await saveNutritionCatalog(s.db, catalog);
  return { ...s, ctx };
}

function apiWith(handler: (url: string) => Response | Promise<Response>) {
  const calls: string[] = [];
  const api = new ApiClient({
    baseUrl: 'https://api.test/api/v1',
    fetch: (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return handler(url);
    }) as typeof fetch,
  });
  api.setTokenSource({
    getAccessToken: async () => 'test-access-token',
    forceRefresh: async () => null,
  });
  return { api, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('nutrition catalog cache', () => {
  it('stores meal types, products and recipes; search is case-insensitive in Russian', async () => {
    const { db } = await setup();
    expect((await getMealTypes(db)).map((m) => m.id)).toEqual(['meal-breakfast', 'meal-lunch']);
    const found = await searchFoods(db, 'ОВСЯН');
    expect(found.map((f) => f.ref.id)).toEqual(['p_oats_rolled', 'rcp_oatmeal']);
    expect((await searchFoods(db, 'oats')).map((f) => f.ref.id)).toContain('p_oats_rolled');
  });

  it('computes recipe nutrition from ingredients and yield, and filters recipes', async () => {
    const { db } = await setup();
    const r = (await getRecipe(db, 'rcp_oatmeal'))!;
    expect(r.nutrition.servingG).toBe(250);
    expect(r.nutrition.perServing.calories).toBe(242);
    expect(r.nutrition.per100g.calories).toBe(96.6);
    expect(await listRecipes(db, { tags: ['dessert'] })).toHaveLength(0);
    expect(await listRecipes(db, { excludeAllergens: ['milk'] })).toHaveLength(0);
    expect(
      await listRecipes(db, { availableProductIds: ['p_oats_rolled', 'p_milk_2_5'] }),
    ).toHaveLength(1);
    expect(await listRecipes(db, { availableProductIds: ['p_oats_rolled'] })).toHaveLength(0);
  });

  it('keeps favorites across catalog refreshes', async () => {
    const { db } = await setup();
    await setFoodFavorite(db, { kind: 'product', id: 'p_oats_rolled' }, true);
    await saveNutritionCatalog(db, { ...catalog, version: 'v2' });
    expect((await listFavoriteFoods(db)).map((f) => f.ref.id)).toEqual(['p_oats_rolled']);
  });
});

describe('food diary', () => {
  it('logs products in grams, millilitres and servings with a nutrition snapshot', async () => {
    const { db, ctx } = await setup();
    const oatsItem = (await getFoodItem(db, { kind: 'product', id: 'p_oats_rolled' }))!;
    const milkItem = (await getFoodItem(db, { kind: 'product', id: 'p_milk_2_5' }))!;
    expect(unitsFor(oatsItem)).toEqual(['g', 'serving']);
    expect(unitsFor(milkItem)).toEqual(['g', 'ml', 'serving']);

    await logFood(ctx, {
      item: oatsItem,
      amount: 60,
      unit: 'g',
      mealTypeId: 'meal-breakfast',
      localDate: '2026-11-27',
    });
    await logFood(ctx, {
      item: milkItem,
      amount: 200,
      unit: 'ml',
      mealTypeId: 'meal-breakfast',
      localDate: '2026-11-27',
    });
    const entries = await listDayEntries(db, '2026-11-27');
    expect(entries.map((e) => [e.name, e.calories, e.unit])).toEqual([
      ['Овсяные хлопья', 227, 'g'],
      ['Молоко 2,5%', 107, 'ml'],
    ]);
    // Клетчатка у молока неизвестна — сумма помечается как частичная.
    const totals = totalsOf(entries);
    expect(totals.total.calories).toBe(334);
    expect(totals.partial.fiberG).toBe(true);
    expect(totals.total.sugarG).toBe(9.7);
    expect((await getDayNutrition(db, '2026-11-27')).calories).toBe(334);

    // Нельзя ввести мл без плотности.
    await expect(
      logFood(ctx, {
        item: oatsItem,
        amount: 100,
        unit: 'ml',
        mealTypeId: 'meal-lunch',
        localDate: '2026-11-27',
      }),
    ).rejects.toThrow(/плотности/);
  });

  it('logs a recipe portion, edits, moves, copies and deletes entries', async () => {
    const { db, ctx } = await setup();
    const recipe = (await getFoodItem(db, { kind: 'recipe', id: 'rcp_oatmeal' }))!;
    const id = await logFood(ctx, {
      item: recipe,
      amount: 1,
      unit: 'serving',
      mealTypeId: 'meal-breakfast',
      localDate: '2026-11-27',
    });
    let e = (await listDayEntries(db, '2026-11-27'))[0]!;
    expect(e).toMatchObject({ recipeId: 'rcp_oatmeal', source: 'recipe', calories: 242 });

    await updateEntryAmount(ctx, id, 150, 'g');
    e = (await listDayEntries(db, '2026-11-27'))[0]!;
    expect(e).toMatchObject({ amount: 150, unit: 'g', calories: 145 });

    await moveEntry(ctx, id, { mealTypeId: 'meal-lunch' });
    const copy = await copyEntry(ctx, id, {
      localDate: '2026-11-28',
      mealTypeId: 'meal-breakfast',
    });
    expect((await listDayEntries(db, '2026-11-28'))[0]).toMatchObject({ id: copy, calories: 145 });
    const groups = groupByMeal(await listDayEntries(db, '2026-11-27'), [
      'meal-breakfast',
      'meal-lunch',
    ]);
    expect(groups.map((g) => [g.mealTypeId, g.entries.length])).toEqual([
      ['meal-breakfast', 0],
      ['meal-lunch', 1],
    ]);
    await deleteEntry(ctx, id);
    expect(await listDayEntries(db, '2026-11-27')).toHaveLength(0);
  });

  it('quick add keeps unknown macros null and scales proportionally on edit', async () => {
    const { db, ctx } = await setup();
    const id = await quickAdd(ctx, {
      calories: 400,
      proteinG: 20,
      mealTypeId: 'meal-lunch',
      localDate: '2026-11-27',
    });
    await updateEntryAmount(ctx, id, 200, 'kcal_quick');
    const [e] = await listDayEntries(db, '2026-11-27');
    expect(e).toMatchObject({ calories: 200, proteinG: 10, fatG: null, source: 'quick_add' });
    await expect(
      quickAdd(ctx, { calories: 0, mealTypeId: 'meal-lunch', localDate: '2026-11-27' }),
    ).rejects.toThrow();
  });

  it('repeats yesterday, keeps recents and weekly stats', async () => {
    const { db, ctx, clock } = await setup();
    const oatsItem = (await getFoodItem(db, { kind: 'product', id: 'p_oats_rolled' }))!;
    await logFood(ctx, {
      item: oatsItem,
      amount: 100,
      unit: 'g',
      mealTypeId: 'meal-breakfast',
      localDate: '2026-11-26',
    });
    await quickAdd(ctx, { calories: 300, mealTypeId: 'meal-lunch', localDate: '2026-11-26' });
    clock.advance(3600_000);
    expect(
      await copyDay(ctx, {
        fromDate: '2026-11-26',
        toDate: '2026-11-27',
        mealTypeId: 'meal-breakfast',
      }),
    ).toBe(1);
    expect(await copyDay(ctx, { fromDate: '2026-11-26', toDate: '2026-11-28' })).toBe(2);
    expect(await copyDay(ctx, { fromDate: '2026-11-20', toDate: '2026-11-28' })).toBe(0);

    expect((await recentFoods(db)).map((f) => f.ref.id)).toEqual(['p_oats_rolled']);
    expect((await searchFoods(db, ''))[0]!.ref.id).toBe('p_oats_rolled');

    const week = await weekSummary(db, '2026-11-28');
    expect(week.days.map((d) => d.calories)).toEqual([0, 0, 0, 0, 679, 379, 679]);
    expect(week.average!.calories).toBe(579);
  });

  it('saved meals re-log all items', async () => {
    const { db, ctx } = await setup();
    const oatsItem = (await getFoodItem(db, { kind: 'product', id: 'p_oats_rolled' }))!;
    await logFood(ctx, {
      item: oatsItem,
      amount: 50,
      unit: 'g',
      mealTypeId: 'meal-breakfast',
      localDate: '2026-11-27',
    });
    await quickAdd(ctx, { calories: 100, mealTypeId: 'meal-breakfast', localDate: '2026-11-27' });
    const mealId = await saveMealFromEntries(
      ctx,
      'Мой завтрак',
      await listDayEntries(db, '2026-11-27'),
    );
    expect((await listSavedMeals(db))[0]).toMatchObject({ name: 'Мой завтрак' });
    expect(
      await logSavedMeal(ctx, mealId, { localDate: '2026-11-28', mealTypeId: 'meal-breakfast' }),
    ).toBe(2);
    expect(totalsOf(await listDayEntries(db, '2026-11-28')).total.calories).toBe(290);
  });

  it('user products sync before the entries that reference them', async () => {
    const { db, ctx } = await setup();
    const server = new FakeSyncServer();
    const engine = new SyncEngine({ db, transport: server, newId: randomUUID });
    const pid = await saveUserProduct(ctx, {
      name: 'Протеиновый батончик',
      brand: 'Домашний',
      gtin14: null,
      baseUnit: 'g',
      servingSize: 60,
      densityGPerMl: null,
      nutrition: n({ calories: 350, proteinG: 30, fatG: 10, carbsG: 35 }),
      allergens: ['milk'],
      source: 'user_input',
    });
    const item = (await getFoodItem(db, { kind: 'user_product', id: pid }))!;
    await logFood(ctx, {
      item,
      amount: 1,
      unit: 'serving',
      mealTypeId: 'meal-lunch',
      localDate: '2026-11-27',
    });
    expect((await searchFoods(db, 'батончик'))[0]!.ref).toEqual({ kind: 'user_product', id: pid });
    const summary = await engine.push();
    expect(summary.rejected).toBe(0);
    const entities = server.pushes.flat().map((c) => c.entity);
    expect(entities).toEqual(['user_products', 'food_entries']);
    const entry = server.pushes.flat()[1]!;
    expect(entry.data).toMatchObject({
      userProductId: pid,
      calories: 210,
      name: 'Протеиновый батончик (Домашний)',
    });
  });
});

describe('barcode lookup chain', () => {
  const offProduct = product({
    id: 'off_04601234567893',
    name: 'Кефир 2,5%',
    brand: 'Простоквашино',
    category: null,
    source: 'open_food_facts',
    sourceRef: '4601234567893',
    sourceLicense: 'ODbL-1.0',
    baseUnit: 'ml',
    per100: n({ calories: 53, proteinG: 2.9, fatG: 2.5, carbsG: 4 }),
    barcodes: ['04601234567893'],
    fetchedAt: '2026-11-27T09:00:00.000Z',
  });

  it('serves catalog barcodes locally and fetches others once from the server', async () => {
    const { db } = await setup();
    const { api, calls } = apiWith(() => json({ product: offProduct, stale: false }));

    const local = await lookupScannedCode(db, api, '4600000000008', 'ean13');
    expect(local).toMatchObject({ kind: 'found', from: 'local' });
    expect(calls).toHaveLength(0);

    const remote = await lookupScannedCode(db, api, '4601234567893', 'ean13');
    expect(remote).toMatchObject({ kind: 'found', from: 'server', gtin14: '04601234567893' });
    expect(calls).toEqual(['https://api.test/api/v1/products/barcode/04601234567893']);
    // Теперь товар доступен в локальном поиске и офлайн.
    expect((await searchFoods(db, 'кефир'))[0]!.ref.id).toBe('off_04601234567893');
  });

  it('falls back to the cached copy offline and reports not found / invalid / urls', async () => {
    const { db } = await setup();
    let mode: 'ok' | 'offline' | 'missing' = 'ok';
    const { api } = apiWith(() => {
      if (mode === 'offline') throw new TypeError('Network request failed');
      if (mode === 'missing')
        return json(
          {
            error: { code: 'PRODUCT_NOT_FOUND', message: 'нет', request_id: 'r', retryable: false },
          },
          404,
        );
      return json({ product: offProduct, stale: false });
    });
    await lookupScannedCode(db, api, '4601234567893');
    mode = 'offline';
    expect(await lookupScannedCode(db, api, '4601234567893')).toMatchObject({
      kind: 'found',
      stale: true,
    });
    expect(await lookupScannedCode(db, api, '4600000000015')).toMatchObject({
      kind: 'unavailable',
      offline: true,
    });
    mode = 'missing';
    expect(await lookupTypedBarcode(db, api, '4600000000022')).toEqual({
      kind: 'not_found',
      gtin14: '04600000000022',
    });
    expect(await lookupTypedBarcode(db, api, '4600000000023')).toEqual({
      kind: 'invalid',
      reason: 'checksum',
    });
    expect(await lookupScannedCode(db, api, 'https://evil.example/pay?x=1', 'qr')).toEqual({
      kind: 'url',
      host: 'evil.example',
    });
  });

  it('extracts the GTIN from a Chestny ZNAK DataMatrix without claiming authenticity', async () => {
    const { db } = await setup();
    const { api, calls } = apiWith(() => json({ product: offProduct, stale: false }));
    const raw = '0104600000000008215abcDEF\u001d93Xy12';
    const res = await lookupScannedCode(db, api, raw, 'datamatrix');
    expect(res).toMatchObject({
      kind: 'found_marking',
      gtin14: '04600000000008',
      serial: '5abcDEF',
    });
    expect(calls).toHaveLength(0);
  });

  it('prefers the user product with the same barcode', async () => {
    const { db, ctx } = await setup();
    const { api, calls } = apiWith(() => json({ product: offProduct, stale: false }));
    const pid = await saveUserProduct(ctx, {
      name: 'Мой кефир',
      brand: null,
      gtin14: '04601234567893',
      baseUnit: 'ml',
      servingSize: null,
      densityGPerMl: 1.03,
      nutrition: n({ calories: 50 }),
      allergens: [],
      source: 'user_input',
    });
    expect(await lookupScannedCode(db, api, '4601234567893')).toMatchObject({
      kind: 'found',
      from: 'user',
      item: { ref: { kind: 'user_product', id: pid } },
    });
    expect(calls).toHaveLength(0);
  });
});

describe('allergy matching', () => {
  it('maps free-text allergies from the questionnaire to allergen codes', async () => {
    const { allergenCodesFromText, matchingAllergens } =
      await import('../src/core/nutrition/allergens');
    expect(allergenCodesFromText(['Арахис', 'лактоза', 'грецкие орехи']).sort()).toEqual([
      'milk',
      'nuts',
      'peanuts',
    ]);
    expect(allergenCodesFromText(['мускатный орех'])).toEqual(['nuts']);
    expect(matchingAllergens(['gluten', 'milk'], ['непереносимость лактозы'])).toEqual(['milk']);
    expect(matchingAllergens(['gluten'], [])).toEqual([]);
  });
});
