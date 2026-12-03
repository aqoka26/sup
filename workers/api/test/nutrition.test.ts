import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BarcodeLookupResult, NutritionCatalog } from '@volt/types';
import { parseOffProduct } from '../src/services/open-food-facts';
import { call, change, guest, uuid } from './helpers';

/** Ответ Open Food Facts API v2 (структура взята из реального ответа, поля сокращены). */
function offBody(code: string, overrides: Record<string, unknown> = {}) {
  return {
    code,
    status: 1,
    status_verbose: 'product found',
    product: {
      code,
      product_name: 'Kefir 2.5%',
      product_name_ru: 'Кефир 2,5%',
      brands: 'Простоквашино, Danone',
      quantity: '930 мл',
      product_quantity: 930,
      product_quantity_unit: 'ml',
      serving_quantity: 200,
      image_front_small_url:
        'https://images.openfoodfacts.org/images/products/kefir/front_ru.200.jpg',
      allergens_tags: ['en:milk'],
      ingredients_text_ru: 'нормализованное молоко, закваска',
      nutriments: {
        'energy-kcal_100g': 53,
        proteins_100g: 2.9,
        fat_100g: 2.5,
        carbohydrates_100g: 4,
        sugars_100g: 4,
        salt_100g: 0.1,
        'saturated-fat_100g': 1.6,
      },
      ...overrides,
    },
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Open Food Facts parser', () => {
  it('normalizes nutriments, unit, brand and allergens', () => {
    const p = parseOffProduct(offBody('4601234567893').product)!;
    expect(p).toMatchObject({
      name: 'Кефир 2,5%',
      brand: 'Простоквашино',
      baseUnit: 'ml',
      servingSize: 200,
      packageSize: 930,
      allergens: ['milk'],
      rejectedFields: [],
    });
    expect(p.per100).toEqual({
      calories: 53,
      proteinG: 2.9,
      fatG: 2.5,
      carbsG: 4,
      fiberG: null,
      sugarG: 4,
      saltG: 0.1,
      saturatedFatG: 1.6,
    });
  });

  it('keeps unknown values as null and rejects impossible ones', () => {
    const p = parseOffProduct({
      code: '4600000000008',
      product_name: 'Батончик',
      nutriments: {
        'energy-kj_100g': 1674,
        proteins_100g: 80,
        fat_100g: 30,
        carbohydrates_100g: 10,
        sugars_100g: 40,
      },
    })!;
    expect(p.per100.calories).toBe(400); // из кДж
    expect(p.per100.proteinG).toBeNull(); // сумма БЖУ > 100 г
    expect(p.per100.sugarG).toBeNull(); // сахара больше, чем углеводов
    expect(p.rejectedFields).toContain('macros');
    expect(p.per100.fiberG).toBeNull();
  });

  it('returns null without a product name', () => {
    expect(parseOffProduct({ code: '4600000000008', nutriments: {} })).toBeNull();
  });
});

describe('nutrition catalog', () => {
  it('returns ≥100 base products, ≥50 recipes and meal types; 304 on the same version', async () => {
    const u = await guest();
    const r = await call('/catalog/nutrition', { token: u.accessToken });
    expect(r.status).toBe(200);
    const catalog = r.json as NutritionCatalog;
    expect(catalog.products.length).toBeGreaterThanOrEqual(100);
    expect(catalog.recipes.length).toBeGreaterThanOrEqual(50);
    expect(catalog.mealTypes.map((m) => m.code)).toEqual(['breakfast', 'lunch', 'dinner', 'snack']);

    const oats = catalog.products.find((p) => p.id === 'p_oats_rolled')!;
    expect(oats).toMatchObject({
      name: 'Овсяные хлопья',
      category: 'grains',
      source: 'catalog',
      baseUnit: 'g',
      servingSize: 50,
      allergens: ['gluten'],
    });
    expect(oats.per100.calories).toBe(379);
    // Неизвестное значение остаётся null.
    expect(catalog.products.find((p) => p.id === 'p_lavash')!.per100.fiberG).toBeNull();

    const ids = new Set(catalog.products.map((p) => p.id));
    for (const rec of catalog.recipes) {
      expect(rec.ingredients.length).toBeGreaterThan(0);
      expect(rec.steps.length).toBeGreaterThan(0);
      for (const i of rec.ingredients) expect(ids.has(i.productId!)).toBe(true);
    }
    const syrniki = catalog.recipes.find((x) => x.id === 'rcp_syrniki')!;
    expect(syrniki.allergens).toEqual(['eggs', 'gluten', 'milk']);
    expect(syrniki.tags).toEqual(
      expect.arrayContaining(['breakfast', 'vegetarian', 'high_protein']),
    );

    const again = await call('/catalog/nutrition', {
      token: u.accessToken,
      headers: { 'If-None-Match': r.headers.get('ETag')! },
    });
    expect(again.status).toBe(304);
  });
});

describe('barcode lookup', () => {
  it('rejects malformed codes and bad check digits', async () => {
    const u = await guest();
    expect((await call('/products/barcode/abc', { token: u.accessToken })).status).toBe(400);
    const bad = await call('/products/barcode/4601234567890', { token: u.accessToken });
    expect(bad.status).toBe(400);
    expect(bad.json.error.code).toBe('INVALID_BARCODE');
  });

  it('fetches from Open Food Facts once, then serves from D1', async () => {
    const u = await guest();
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => json(offBody('4601234567893')));
    const first = await call('/products/barcode/4601234567893', { token: u.accessToken });
    expect(first.status).toBe(200);
    const res = first.json as BarcodeLookupResult;
    expect(res.stale).toBe(false);
    expect(res.product).toMatchObject({
      id: 'off_04601234567893',
      source: 'open_food_facts',
      sourceLicense: 'ODbL-1.0',
      baseUnit: 'ml',
      barcodes: ['04601234567893'],
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const [url, init] = spy.mock.calls[0]!;
    expect(String(url)).toMatch(
      /^https:\/\/world\.openfoodfacts\.org\/api\/v2\/product\/4601234567893\?fields=code,/,
    );
    expect(new Headers(init?.headers).get('User-Agent')).toMatch(/^VoltFitAI\//);

    // GTIN-14 с ведущим нулём и EAN-13 — один и тот же товар; повторный запрос не идёт в OFF.
    const second = await call('/products/barcode/04601234567893', { token: u.accessToken });
    expect(second.json.product.id).toBe('off_04601234567893');
    expect(spy).toHaveBeenCalledTimes(1);

    // Товар находится поиском по названию.
    const search = await call('/products/search?q=кефир', { token: u.accessToken });
    expect(search.json.products.map((p: { id: string }) => p.id)).toContain('off_04601234567893');
  });

  it('caches "not found" and reports upstream outages as retryable 503', async () => {
    const u = await guest();
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () =>
        json({ status: 0, status_verbose: 'product not found' }, 404),
      );
    const missing = await call('/products/barcode/4600000000008', { token: u.accessToken });
    expect(missing.status).toBe(404);
    expect(missing.json.error.code).toBe('PRODUCT_NOT_FOUND');
    await call('/products/barcode/4600000000008', { token: u.accessToken });
    expect(spy).toHaveBeenCalledTimes(1);

    spy.mockImplementation(async () => new Response('Too Many Requests', { status: 429 }));
    const limited = await call('/products/barcode/4600000000015', { token: u.accessToken });
    expect(limited.status).toBe(503);
    expect(limited.json.error).toMatchObject({ code: 'UPSTREAM_UNAVAILABLE', retryable: true });
    expect(limited.headers.get('Retry-After')).toBe('60');

    spy.mockImplementation(async () => {
      throw new DOMException('timed out', 'TimeoutError');
    });
    const timeout = await call('/products/barcode/4600000000022', { token: u.accessToken });
    expect(timeout.status).toBe(503);
    expect(timeout.json.error.details).toEqual({ reason: 'timeout' });
  });

  it('search puts catalog products first and fills the base from Open Food Facts once', async () => {
    const u = await guest();
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      expect(url).toContain('/cgi/search.pl?');
      return Response.json({
        products: [
          {
            code: '4607001771234',
            product_name: 'Гречка ядрица Мистраль',
            brands: 'Мистраль',
            nutriments: {
              'energy-kcal_100g': 313,
              proteins_100g: 12.6,
              fat_100g: 3.3,
              carbohydrates_100g: 57.1,
            },
          },
          { code: '123', product_name: 'Без калорий', nutriments: {} },
        ],
      });
    });
    const r = await call('/products/search?q=гречка', { token: u.accessToken });
    expect(r.json.products[0].source).toBe('catalog');
    const off = r.json.products.find((p: { source: string }) => p.source === 'open_food_facts');
    expect(off).toMatchObject({ name: 'Гречка ядрица Мистраль', brand: 'Мистраль' });
    expect(spy).toHaveBeenCalledTimes(1);
    // Повторный запрос берёт сохранённые товары и не обращается к OFF.
    const again = await call('/products/search?q=гречка', { token: u.accessToken });
    expect(again.json.products.length).toBe(r.json.products.length);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('user products and food entries sync', () => {
  const nutrition = {
    calories: 250,
    proteinG: 10,
    fatG: 12,
    carbsG: 25,
    fiberG: null,
    sugarG: 5,
    saltG: 0.8,
    saturatedFatG: null,
  };

  it('syncs a user product and diary entries referencing it and a catalog product', async () => {
    const u = await guest();
    const productId = uuid();
    const r = await call('/sync/push', {
      token: u.accessToken,
      body: {
        changes: [
          change('user_products', productId, {
            name: 'Домашний пирог',
            brand: null,
            gtin14: null,
            baseUnit: 'g',
            servingSize: 120,
            densityGPerMl: null,
            nutrition,
            allergens: ['gluten', 'eggs'],
            source: 'user_input',
          }),
          change('food_entries', uuid(), {
            localDate: '2026-11-27',
            mealTypeId: 'meal-breakfast',
            productId: null,
            userProductId: productId,
            recipeId: null,
            name: 'Домашний пирог',
            amount: 1,
            unit: 'serving',
            calories: 300,
            proteinG: 12,
            fatG: 14.4,
            carbsG: 30,
            fiberG: null,
            sugarG: 6,
            saltG: 1,
            saturatedFatG: null,
            source: 'user_input',
            isEstimate: false,
            eatenAt: '2026-11-27T08:00:00.000Z',
          }),
          change('food_entries', uuid(), {
            localDate: '2026-11-27',
            mealTypeId: 'meal-lunch',
            productId: 'p_buckwheat_cooked',
            userProductId: null,
            recipeId: null,
            name: 'Гречка варёная',
            amount: 200,
            unit: 'g',
            calories: 184,
            proteinG: 6.8,
            fatG: 1.2,
            carbsG: 39.8,
            fiberG: 5.4,
            sugarG: 1.8,
            saltG: 0,
            saturatedFatG: 0.2,
            source: 'database',
            isEstimate: false,
            eatenAt: '2026-11-27T13:00:00.000Z',
          }),
          change('food_entries', uuid(), {
            localDate: '2026-11-27',
            mealTypeId: 'meal-dinner',
            productId: null,
            userProductId: null,
            recipeId: 'rcp_syrniki',
            name: 'Сырники на сковороде',
            amount: 1,
            unit: 'serving',
            calories: 393,
            proteinG: 36,
            fatG: 13,
            carbsG: 30,
            fiberG: null,
            sugarG: null,
            saltG: null,
            saturatedFatG: null,
            source: 'recipe',
            isEstimate: false,
            eatenAt: '2026-11-27T19:00:00.000Z',
          }),
        ],
      },
    });
    expect(r.json.results.map((x: { status: string }) => x.status)).toEqual([
      'applied',
      'applied',
      'applied',
      'applied',
    ]);

    const pull = await call('/sync/pull?cursor=0', { token: u.accessToken });
    const product = pull.json.records.find((c: { entity: string }) => c.entity === 'user_products');
    expect(product.data).toMatchObject({
      name: 'Домашний пирог',
      nutrition,
      allergens: ['gluten', 'eggs'],
    });
  });

  it('rejects invalid user products and foreign references', async () => {
    const u = await guest();
    const other = await guest();
    const foreign = uuid();
    await call('/sync/push', {
      token: other.accessToken,
      body: {
        changes: [
          change('user_products', foreign, {
            name: 'Чужой продукт',
            brand: null,
            gtin14: null,
            baseUnit: 'g',
            servingSize: null,
            densityGPerMl: null,
            nutrition,
            allergens: [],
            source: 'user_input',
          }),
        ],
      },
    });
    const r = await call('/sync/push', {
      token: u.accessToken,
      body: {
        changes: [
          change('user_products', uuid(), {
            name: 'Ошибка',
            brand: null,
            gtin14: '04601234567890',
            baseUnit: 'g',
            servingSize: null,
            densityGPerMl: null,
            nutrition: { ...nutrition, proteinG: 90, fatG: 20 },
            allergens: [],
            source: 'user_input',
          }),
          change('food_entries', uuid(), {
            localDate: '2026-11-27',
            mealTypeId: 'meal-snack',
            productId: null,
            userProductId: foreign,
            recipeId: null,
            name: 'Чужой продукт',
            amount: 100,
            unit: 'g',
            calories: 250,
            proteinG: null,
            fatG: null,
            carbsG: null,
            fiberG: null,
            sugarG: null,
            saltG: null,
            saturatedFatG: null,
            source: 'user_input',
            isEstimate: false,
            eatenAt: '2026-11-27T16:00:00.000Z',
          }),
        ],
      },
    });
    expect(r.json.results[0]).toMatchObject({ status: 'rejected', errorCode: 'VALIDATION_ERROR' });
    expect(r.json.results[1]).toMatchObject({
      status: 'rejected',
      errorCode: 'REFERENCE_NOT_FOUND:userProductId',
    });
  });
});
