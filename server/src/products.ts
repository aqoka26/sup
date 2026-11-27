/** Open Food Facts lookup, normalized to per-100g nutrition. */

export interface Product {
  barcode: string;
  name: string;
  brand?: string;
  image_url?: string;
  per100g: { calories: number; protein: number; fats: number; carbs: number };
  serving_grams?: number;
  source: 'openfoodfacts';
}

const OFF_URL = 'https://world.openfoodfacts.org/api/v0/product/';
const USER_AGENT = 'SupFitnessApp/1.0 (server)';

const n = (v: unknown): number => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(x) ? Math.round(x * 10) / 10 : 0;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalizeOffProduct(barcode: string, p: any): Product | null {
  if (!p) return null;
  const nm = p.nutriments ?? {};
  let calories = n(nm['energy-kcal_100g']);
  if (!calories && nm['energy_100g']) calories = Math.round(n(nm['energy_100g']) / 4.184);
  const name: string =
    p.product_name_ru || p.product_name || p.generic_name_ru || p.generic_name || '';
  if (!name && !calories) return null;
  const serving = n(p.serving_quantity);
  return {
    barcode,
    name: name || `Товар ${barcode}`,
    brand: p.brands ? String(p.brands).split(',')[0].trim() : undefined,
    image_url: p.image_front_small_url || p.image_url || undefined,
    per100g: {
      calories,
      protein: n(nm.proteins_100g),
      fats: n(nm.fat_100g),
      carbs: n(nm.carbohydrates_100g),
    },
    serving_grams: serving || undefined,
    source: 'openfoodfacts',
  };
}

const cache = new Map<string, { at: number; value: Product | null }>();
const TTL_MS = 6 * 60 * 60 * 1000;
const MAX_ENTRIES = 2000;

export async function lookupProduct(barcode: string): Promise<Product | null> {
  const hit = cache.get(barcode);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;

  const res = await fetch(`${OFF_URL}${encodeURIComponent(barcode)}.json`, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Open Food Facts: HTTP ${res.status}`);
  const data = (await res.json()) as { status?: number; product?: unknown };
  const value = data.status === 1 ? normalizeOffProduct(barcode, data.product) : null;

  if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  cache.set(barcode, { at: Date.now(), value });
  return value;
}
