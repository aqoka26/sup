import type { AllergenCode, NutrientsFull } from '@volt/types';

/**
 * Адаптер Open Food Facts (API v2, чтение товара по штрихкоду).
 * Документация: https://openfoodfacts.github.io/openfoodfacts-server/api/
 *  - GET /api/v2/product/{code}?fields=… — запрашиваем только нужные поля;
 *  - обязательный User-Agent вида «AppName/Version (контакт)»;
 *  - лимит чтения товаров — 100 запросов в минуту с одного IP, поэтому ответы кэшируются в D1
 *    (положительные) и KV (отсутствие товара);
 *  - данные распространяются по лицензии ODbL-1.0: в приложении показывается атрибуция.
 */

export const OFF_LICENSE = 'ODbL-1.0';
export const OFF_FIELDS = [
  'code',
  'product_name',
  'product_name_ru',
  'brands',
  'image_front_small_url',
  'serving_quantity',
  'product_quantity',
  'product_quantity_unit',
  'quantity',
  'nutriments',
  'allergens_tags',
  'ingredients_text',
  'ingredients_text_ru',
].join(',');

const ALLERGEN_MAP: Record<string, AllergenCode> = {
  'en:gluten': 'gluten',
  'en:milk': 'milk',
  'en:eggs': 'eggs',
  'en:fish': 'fish',
  'en:crustaceans': 'crustaceans',
  'en:molluscs': 'molluscs',
  'en:nuts': 'nuts',
  'en:peanuts': 'peanuts',
  'en:soybeans': 'soy',
  'en:sesame-seeds': 'sesame',
  'en:celery': 'celery',
  'en:mustard': 'mustard',
};

export interface OffProduct {
  code: string;
  name: string;
  brand: string | null;
  imageUrl: string | null;
  baseUnit: 'g' | 'ml';
  servingSize: number | null;
  packageSize: number | null;
  per100: NutrientsFull;
  allergens: AllergenCode[];
  ingredientsText: string | null;
  /** Значения, отброшенные как некорректные (для журнала качества данных). */
  rejectedFields: string[];
}

export type OffLookup =
  | { kind: 'found'; product: OffProduct }
  | { kind: 'not_found' }
  | { kind: 'unavailable'; reason: 'rate_limited' | 'timeout' | 'network' | 'bad_response' };

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim().replace(/\s+/g, ' ');
  return t ? t.slice(0, max) : null;
};

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

const round1 = (v: number) => Math.round(v * 10) / 10;

/** Разбор ответа OFF в нормализованный продукт. Возвращает null, если нет названия. */
export function parseOffProduct(raw: unknown): OffProduct | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  const code = str(p.code, 14);
  const name = str(p.product_name_ru, 160) ?? str(p.product_name, 160);
  if (!code || !name) return null;

  const n = (p.nutriments && typeof p.nutriments === 'object' ? p.nutriments : {}) as Record<
    string,
    unknown
  >;
  const rejected: string[] = [];
  const pick = (key: string, max: number, field: string): number | null => {
    const v = num(n[key]);
    if (v === null) return null;
    if (v < 0 || v > max) {
      rejected.push(field);
      return null;
    }
    return round1(v);
  };

  let calories = pick('energy-kcal_100g', 950, 'calories');
  if (calories === null && !rejected.includes('calories')) {
    const kj = num(n['energy-kj_100g']) ?? num(n['energy_100g']);
    if (kj !== null && kj >= 0 && kj <= 3975) calories = Math.round(kj / 4.184);
  }
  const per100: NutrientsFull = {
    calories: calories === null ? null : Math.round(calories),
    proteinG: pick('proteins_100g', 100, 'proteinG'),
    fatG: pick('fat_100g', 100, 'fatG'),
    carbsG: pick('carbohydrates_100g', 100, 'carbsG'),
    fiberG: pick('fiber_100g', 100, 'fiberG'),
    sugarG: pick('sugars_100g', 100, 'sugarG'),
    saltG: pick('salt_100g', 100, 'saltG'),
    saturatedFatG: pick('saturated-fat_100g', 100, 'saturatedFatG'),
  };
  // Согласованность: сумма БЖУ на 100 г не может превышать 100 г (с запасом на округление),
  // сахар не больше углеводов, насыщенные жиры не больше жиров.
  if (per100.sugarG !== null && per100.carbsG !== null && per100.sugarG > per100.carbsG + 0.5) {
    rejected.push('sugarG');
    per100.sugarG = null;
  }
  if (
    per100.saturatedFatG !== null &&
    per100.fatG !== null &&
    per100.saturatedFatG > per100.fatG + 0.5
  ) {
    rejected.push('saturatedFatG');
    per100.saturatedFatG = null;
  }

  if ((per100.proteinG ?? 0) + (per100.fatG ?? 0) + (per100.carbsG ?? 0) > 105) {
    rejected.push('macros');
    per100.proteinG = per100.fatG = per100.carbsG = null;
  }
  const unit = str(p.product_quantity_unit, 8)?.toLowerCase();
  const quantity = str(p.quantity, 40)?.toLowerCase() ?? '';
  const baseUnit: 'g' | 'ml' = unit === 'ml' || /\d\s*(ml|мл|l|л|cl)\b/.test(quantity) ? 'ml' : 'g';
  const servingSize = num(p.serving_quantity);
  const packageSize = num(p.product_quantity);
  const image = str(p.image_front_small_url, 500);

  const allergens = Array.isArray(p.allergens_tags)
    ? [
        ...new Set(
          p.allergens_tags
            .map((t) => (typeof t === 'string' ? ALLERGEN_MAP[t] : undefined))
            .filter((a): a is AllergenCode => a !== undefined),
        ),
      ]
    : [];

  return {
    code,
    name,
    brand: str(p.brands, 120)?.split(',')[0]?.trim() ?? null,
    imageUrl: image && image.startsWith('https://') ? image : null,
    baseUnit,
    servingSize:
      servingSize !== null && servingSize > 0 && servingSize <= 5000 ? servingSize : null,
    packageSize:
      packageSize !== null && packageSize > 0 && packageSize <= 100000 ? packageSize : null,
    per100,
    allergens,
    ingredientsText: str(p.ingredients_text_ru, 4000) ?? str(p.ingredients_text, 4000),
    rejectedFields: rejected,
  };
}

export interface OffConfig {
  baseUrl: string;
  userAgent: string;
  timeoutMs: number;
}

/** Запрос товара в Open Food Facts. Сетевые ошибки и лимиты не выбрасываются, а возвращаются. */
export async function lookupOpenFoodFacts(
  code: string,
  config: OffConfig,
  fetcher: typeof fetch = fetch,
): Promise<OffLookup> {
  const url = `${config.baseUrl.replace(/\/$/, '')}/api/v2/product/${encodeURIComponent(code)}?fields=${OFF_FIELDS}`;
  let res: Response;
  try {
    res = await fetcher(url, {
      headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    return {
      kind: 'unavailable',
      reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network',
    };
  }
  if (res.status === 429) return { kind: 'unavailable', reason: 'rate_limited' };
  if (res.status === 404) return { kind: 'not_found' };
  if (!res.ok) return { kind: 'unavailable', reason: 'bad_response' };
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { kind: 'unavailable', reason: 'bad_response' };
  }
  const b = (body ?? {}) as { status?: unknown; product?: unknown };
  if (b.status === 0 || b.status === 'failure' || !b.product) return { kind: 'not_found' };
  const product = parseOffProduct(b.product);
  return product ? { kind: 'found', product } : { kind: 'not_found' };
}

/**
 * Поиск товаров в Open Food Facts по названию (cgi/search.pl). У OFF лимит поиска —
 * 10 запросов в минуту с IP, поэтому вызывающий код кэширует ответы и ограничивает частоту.
 * Возвращает только товары со штрихкодом и известной калорийностью.
 */
export async function searchOpenFoodFacts(
  query: string,
  config: OffConfig,
  pageSize = 24,
  fetcher: typeof fetch = fetch,
): Promise<{ kind: 'ok'; products: OffProduct[] } | { kind: 'unavailable'; reason: string }> {
  const params = new URLSearchParams({
    search_terms: query,
    search_simple: '1',
    action: 'process',
    json: '1',
    page_size: String(pageSize),
    sort_by: 'unique_scans_n',
    fields: OFF_FIELDS,
    lc: 'ru',
  });
  let res: Response;
  try {
    res = await fetcher(`${config.baseUrl.replace(/\/$/, '')}/cgi/search.pl?${params}`, {
      headers: { 'User-Agent': config.userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    return { kind: 'unavailable', reason: name === 'TimeoutError' ? 'timeout' : 'network' };
  }
  if (res.status === 429) return { kind: 'unavailable', reason: 'rate_limited' };
  if (!res.ok) return { kind: 'unavailable', reason: 'bad_response' };
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { kind: 'unavailable', reason: 'bad_response' };
  }
  const list = (body as { products?: unknown }).products;
  const products = (Array.isArray(list) ? list : [])
    .map((p) => parseOffProduct(p))
    .filter(
      (p): p is OffProduct => p !== null && p.per100.calories !== null && /^\d{8,14}$/.test(p.code),
    );
  return { kind: 'ok', products };
}
