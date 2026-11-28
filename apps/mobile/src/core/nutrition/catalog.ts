import { recipeNutrition, type RecipeNutrition } from '@volt/calculations';
import type {
  AllergenCode,
  CatalogRecipe,
  FoodProduct,
  MealTypeRef,
  NutrientsFull,
  NutritionCatalog,
  ProductCategory,
  RecipeTag,
} from '@volt/types';
import type { UserProductData } from '@volt/validation';
import type { ApiClient } from '../api/client';
import type { SqlDatabase, SqlExecutor } from '../db/types';
import { normalizeSearch } from '../training/catalog';

const VERSION_KEY = 'nutrition_catalog_version';
const FETCHED_KEY = 'nutrition_catalog_fetched_at';
const MEAL_TYPES_KEY = 'meal_types';

/** Встроенные приёмы пищи (совпадают с сидом D1) — до первой загрузки каталога. */
export const DEFAULT_MEAL_TYPES: readonly MealTypeRef[] = [
  { id: 'meal-breakfast', code: 'breakfast', name: 'Завтрак', sortOrder: 1 },
  { id: 'meal-lunch', code: 'lunch', name: 'Обед', sortOrder: 2 },
  { id: 'meal-dinner', code: 'dinner', name: 'Ужин', sortOrder: 3 },
  { id: 'meal-snack', code: 'snack', name: 'Перекус', sortOrder: 4 },
];

export type FoodKind = 'product' | 'user_product' | 'recipe';
export interface FoodRef {
  kind: FoodKind;
  id: string;
}

export const foodKey = (ref: FoodRef) => `${ref.kind}:${ref.id}`;
export function parseFoodKey(key: string): FoodRef | null {
  const i = key.indexOf(':');
  const kind = key.slice(0, i);
  const id = key.slice(i + 1);
  if (i < 1 || !id) return null;
  return kind === 'product' || kind === 'user_product' || kind === 'recipe' ? { kind, id } : null;
}

/** Единое представление того, что можно добавить в дневник: продукт, свой продукт или рецепт. */
export interface FoodItem {
  ref: FoodRef;
  name: string;
  brand: string | null;
  category: ProductCategory | null;
  source: 'catalog' | 'open_food_facts' | 'user' | 'recipe';
  sourceLicense: string | null;
  baseUnit: 'g' | 'ml';
  servingSize: number | null;
  servingLabel: string | null;
  densityGPerMl: number | null;
  per100: NutrientsFull;
  allergens: AllergenCode[];
  ingredientsText: string | null;
  imageUrl: string | null;
  isFavorite: boolean;
}

// ───────────────────────── Загрузка каталога ─────────────────────────

async function getState(db: SqlExecutor, key: string): Promise<string | null> {
  return (
    (await db.first<{ value: string }>('SELECT value FROM sync_state WHERE key = ?', [key]))
      ?.value ?? null
  );
}

async function setState(tx: SqlExecutor, key: string, value: string) {
  await tx.run(
    'INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}

/** Условная загрузка каталога питания (продукты, рецепты, приёмы пищи). true — обновился. */
export async function refreshNutritionCatalog(db: SqlDatabase, api: ApiClient): Promise<boolean> {
  const current = await getState(db, VERSION_KEY);
  const catalog = await api.get<NutritionCatalog | undefined>('/catalog/nutrition', {
    headers: current ? { 'If-None-Match': `"${current}"` } : {},
  });
  if (!catalog) return false;
  await saveNutritionCatalog(db, catalog);
  return true;
}

async function putProduct(tx: SqlExecutor, p: FoodProduct, origin: 'catalog' | 'off') {
  await tx.run(
    `INSERT INTO product_cache (id, gtin14, data_json, name_search, fetched_at, origin, category)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET gtin14 = excluded.gtin14, data_json = excluded.data_json,
       name_search = excluded.name_search, fetched_at = excluded.fetched_at, origin = excluded.origin,
       category = excluded.category`,
    [
      p.id,
      p.barcodes[0] ?? null,
      JSON.stringify(p),
      normalizeSearch([p.name, p.brand, p.nameEn].filter(Boolean).join(' ')),
      p.fetchedAt ?? p.updatedAt,
      origin,
      p.category,
    ],
  );
}

export async function saveNutritionCatalog(db: SqlDatabase, catalog: NutritionCatalog) {
  await db.transaction(async (tx) => {
    // Товары из Open Food Facts и отметки «последнее использование» не трогаем.
    await tx.run(`DELETE FROM product_cache WHERE origin = 'catalog'`);
    for (const p of catalog.products) await putProduct(tx, p, 'catalog');
    await tx.run('DELETE FROM recipe_cache');
    for (const r of catalog.recipes)
      await tx.run('INSERT INTO recipe_cache (id, data_json, title_search) VALUES (?, ?, ?)', [
        r.id,
        JSON.stringify(r),
        normalizeSearch(r.title),
      ]);
    await tx.run(
      `INSERT INTO reference_cache (key, data_json) VALUES (?, ?)
       ON CONFLICT (key) DO UPDATE SET data_json = excluded.data_json`,
      [MEAL_TYPES_KEY, JSON.stringify(catalog.mealTypes)],
    );
    await setState(tx, VERSION_KEY, catalog.version);
    await setState(tx, FETCHED_KEY, new Date().toISOString());
  });
}

/** Сохраняет товар, полученный с сервера (по штрихкоду или поиском), для работы офлайн. */
export async function cacheProduct(db: SqlExecutor, product: FoodProduct): Promise<void> {
  await putProduct(db, product, product.source === 'catalog' ? 'catalog' : 'off');
}

export async function hasNutritionCatalog(db: SqlExecutor): Promise<boolean> {
  return (await getState(db, VERSION_KEY)) !== null;
}

export async function getMealTypes(db: SqlExecutor): Promise<MealTypeRef[]> {
  const row = await db.first<{ data_json: string }>(
    'SELECT data_json FROM reference_cache WHERE key = ?',
    [MEAL_TYPES_KEY],
  );
  const list = row ? (JSON.parse(row.data_json) as MealTypeRef[]) : [...DEFAULT_MEAL_TYPES];
  return list.sort((a, b) => a.sortOrder - b.sortOrder);
}

// ───────────────────────── Преобразование в FoodItem ─────────────────────────

async function favoriteSet(db: SqlExecutor): Promise<Set<string>> {
  const rows = await db.all<{ kind: FoodKind; ref_id: string }>(
    'SELECT kind, ref_id FROM food_favorites',
  );
  return new Set(rows.map((r) => `${r.kind}:${r.ref_id}`));
}

function productToItem(p: FoodProduct, fav: Set<string>): FoodItem {
  const ref: FoodRef = { kind: 'product', id: p.id };
  return {
    ref,
    name: p.name,
    brand: p.brand,
    category: p.category,
    source: p.source,
    sourceLicense: p.sourceLicense,
    baseUnit: p.baseUnit,
    servingSize: p.servingSize,
    servingLabel: p.servingLabel,
    densityGPerMl: p.densityGPerMl,
    per100: p.per100,
    allergens: p.allergens,
    ingredientsText: p.ingredientsText,
    imageUrl: p.imageUrl,
    isFavorite: fav.has(foodKey(ref)),
  };
}

interface UserProductRow {
  id: string;
  name: string;
  brand: string | null;
  gtin14: string | null;
  base_unit: 'g' | 'ml';
  serving_size: number | null;
  density_g_per_ml: number | null;
  nutrition_json: string;
  allergens_json: string;
  source: UserProductData['source'];
}

export interface UserProductRecord extends UserProductData {
  id: string;
}

export function rowToUserProduct(r: UserProductRow): UserProductRecord {
  return {
    id: r.id,
    name: r.name,
    brand: r.brand,
    gtin14: r.gtin14,
    baseUnit: r.base_unit,
    servingSize: r.serving_size,
    densityGPerMl: r.density_g_per_ml,
    nutrition: JSON.parse(r.nutrition_json) as NutrientsFull,
    allergens: JSON.parse(r.allergens_json) as AllergenCode[],
    source: r.source,
  };
}

function userProductToItem(u: UserProductRecord, fav: Set<string>): FoodItem {
  const ref: FoodRef = { kind: 'user_product', id: u.id };
  return {
    ref,
    name: u.name,
    brand: u.brand,
    category: null,
    source: 'user',
    sourceLicense: null,
    baseUnit: u.baseUnit,
    servingSize: u.servingSize,
    servingLabel: null,
    densityGPerMl: u.densityGPerMl,
    per100: u.nutrition,
    allergens: u.allergens,
    ingredientsText: null,
    imageUrl: null,
    isFavorite: fav.has(foodKey(ref)),
  };
}

export interface RecipeWithNutrition extends CatalogRecipe {
  nutrition: RecipeNutrition;
  isFavorite: boolean;
}

async function recipeProducts(db: SqlExecutor, recipes: readonly CatalogRecipe[]) {
  const ids = [
    ...new Set(recipes.flatMap((r) => r.ingredients.map((i) => i.productId).filter(Boolean))),
  ] as string[];
  const map = new Map<string, { per100: NutrientsFull }>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const rows = await db.all<{ id: string; data_json: string }>(
      `SELECT id, data_json FROM product_cache WHERE id IN (${chunk.map(() => '?').join(', ')})`,
      chunk,
    );
    for (const r of rows) map.set(r.id, JSON.parse(r.data_json) as FoodProduct);
  }
  return map;
}

function withNutrition(
  recipes: CatalogRecipe[],
  products: Map<string, { per100: NutrientsFull }>,
  fav: Set<string>,
): RecipeWithNutrition[] {
  return recipes.map((r) => ({
    ...r,
    nutrition: recipeNutrition(r, products),
    isFavorite: fav.has(`recipe:${r.id}`),
  }));
}

function recipeToItem(r: RecipeWithNutrition): FoodItem {
  return {
    ref: { kind: 'recipe', id: r.id },
    name: r.title,
    brand: null,
    category: null,
    source: 'recipe',
    sourceLicense: null,
    baseUnit: 'g',
    servingSize: r.nutrition.servingG,
    servingLabel: 'порция',
    densityGPerMl: null,
    per100: r.nutrition.per100g,
    allergens: r.allergens,
    ingredientsText: r.ingredients.map((i) => i.name).join(', '),
    imageUrl: null,
    isFavorite: r.isFavorite,
  };
}

// ───────────────────────── Чтение ─────────────────────────

export async function getFoodItem(db: SqlExecutor, ref: FoodRef): Promise<FoodItem | null> {
  const fav = await favoriteSet(db);
  if (ref.kind === 'product') {
    const row = await db.first<{ data_json: string }>(
      'SELECT data_json FROM product_cache WHERE id = ?',
      [ref.id],
    );
    return row ? productToItem(JSON.parse(row.data_json) as FoodProduct, fav) : null;
  }
  if (ref.kind === 'user_product') {
    const row = await db.first<UserProductRow>(
      'SELECT * FROM user_products WHERE id = ? AND deleted_at IS NULL',
      [ref.id],
    );
    return row ? userProductToItem(rowToUserProduct(row), fav) : null;
  }
  const recipe = await getRecipe(db, ref.id);
  return recipe ? recipeToItem(recipe) : null;
}

export async function getRecipe(db: SqlExecutor, id: string): Promise<RecipeWithNutrition | null> {
  const row = await db.first<{ data_json: string }>(
    'SELECT data_json FROM recipe_cache WHERE id = ?',
    [id],
  );
  if (!row) return null;
  const recipe = JSON.parse(row.data_json) as CatalogRecipe;
  const [r] = withNutrition([recipe], await recipeProducts(db, [recipe]), await favoriteSet(db));
  return r ?? null;
}

export interface RecipeFilter {
  query?: string;
  tags?: readonly RecipeTag[];
  maxTimeMin?: number;
  /** Исключить рецепты с этими аллергенами (из профиля). */
  excludeAllergens?: readonly AllergenCode[];
  /** «По доступным ингредиентам»: доля ингредиентов, которые есть у пользователя, ≥ minCoverage. */
  availableProductIds?: readonly string[];
  minCoverage?: number;
  favoritesOnly?: boolean;
}

export async function listRecipes(
  db: SqlExecutor,
  filter: RecipeFilter = {},
): Promise<RecipeWithNutrition[]> {
  const q = filter.query ? normalizeSearch(filter.query) : '';
  const rows = await db.all<{ data_json: string }>(
    `SELECT data_json FROM recipe_cache ${q ? 'WHERE title_search LIKE ?' : ''} ORDER BY title_search`,
    q ? [`%${q}%`] : [],
  );
  let recipes = rows.map((r) => JSON.parse(r.data_json) as CatalogRecipe);
  if (filter.tags?.length)
    recipes = recipes.filter((r) => filter.tags!.every((t) => r.tags.includes(t)));
  if (filter.maxTimeMin !== undefined)
    recipes = recipes.filter((r) => (r.prepTimeMin ?? Infinity) <= filter.maxTimeMin!);
  if (filter.excludeAllergens?.length)
    recipes = recipes.filter((r) => !r.allergens.some((a) => filter.excludeAllergens!.includes(a)));
  if (filter.availableProductIds) {
    const have = new Set(filter.availableProductIds);
    const min = filter.minCoverage ?? 0.7;
    recipes = recipes.filter((r) => {
      const needed = r.ingredients.filter(
        (i) => !i.optional && i.productId !== 'p_water' && i.productId !== 'p_salt',
      );
      const covered = needed.filter((i) => i.productId && have.has(i.productId)).length;
      return needed.length > 0 && covered / needed.length >= min;
    });
  }
  const fav = await favoriteSet(db);
  if (filter.favoritesOnly) recipes = recipes.filter((r) => fav.has(`recipe:${r.id}`));
  return withNutrition(recipes, await recipeProducts(db, recipes), fav);
}

export interface FoodSearchOptions {
  limit?: number;
  category?: ProductCategory;
  includeRecipes?: boolean;
}

/**
 * Локальный поиск по цепочке: свои продукты → кэш (каталог и сохранённые товары OFF) → рецепты.
 * Работает офлайн.
 */
export async function searchFoods(
  db: SqlExecutor,
  query: string,
  opts: FoodSearchOptions = {},
): Promise<FoodItem[]> {
  const limit = opts.limit ?? 40;
  const q = normalizeSearch(query);
  const fav = await favoriteSet(db);
  const out: FoodItem[] = [];

  const users = (
    await db.all<UserProductRow>(
      'SELECT * FROM user_products WHERE deleted_at IS NULL ORDER BY name',
    )
  )
    .map(rowToUserProduct)
    .filter((u) => !q || normalizeSearch(`${u.name} ${u.brand ?? ''}`).includes(q));
  out.push(...users.map((u) => userProductToItem(u, fav)));

  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q) {
    where.push('name_search LIKE ?');
    params.push(`%${q}%`);
  }
  if (opts.category) {
    where.push('category = ?');
    params.push(opts.category);
  }
  // Сначала названия, начинающиеся с запроса, затем короткие (более общие) названия.
  const rows = await db.all<{ data_json: string }>(
    `SELECT data_json FROM product_cache ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY ${q ? '(name_search LIKE ?) DESC,' : ''} last_used_at IS NULL, last_used_at DESC, length(name_search)
     LIMIT ?`,
    [...params, ...(q ? [`${q}%`] : []), limit],
  );
  out.push(...rows.map((r) => productToItem(JSON.parse(r.data_json) as FoodProduct, fav)));

  if (opts.includeRecipes !== false && !opts.category && q) {
    const recipes = await listRecipes(db, { query });
    out.push(...recipes.slice(0, 10).map(recipeToItem));
  }
  return out.slice(0, limit);
}

/** Поиск в облачном каталоге (включая товары OFF, которые уже кто-то сканировал). */
export async function searchRemoteProducts(api: ApiClient, query: string): Promise<FoodProduct[]> {
  const res = await api.get<{ products: FoodProduct[] }>('/products/search', {
    query: { q: query, limit: 20 },
  });
  return res.products;
}

export async function listFavoriteFoods(db: SqlExecutor): Promise<FoodItem[]> {
  const rows = await db.all<{ kind: FoodKind; ref_id: string }>(
    'SELECT kind, ref_id FROM food_favorites ORDER BY created_at DESC',
  );
  const items: FoodItem[] = [];
  for (const r of rows) {
    const item = await getFoodItem(db, { kind: r.kind, id: r.ref_id });
    if (item) items.push(item);
  }
  return items;
}

export async function setFoodFavorite(db: SqlExecutor, ref: FoodRef, favorite: boolean) {
  if (favorite)
    await db.run(
      'INSERT INTO food_favorites (kind, ref_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
      [ref.kind, ref.id, new Date().toISOString()],
    );
  else await db.run('DELETE FROM food_favorites WHERE kind = ? AND ref_id = ?', [ref.kind, ref.id]);
}

export async function listUserProducts(db: SqlExecutor): Promise<UserProductRecord[]> {
  return (
    await db.all<UserProductRow>(
      'SELECT * FROM user_products WHERE deleted_at IS NULL ORDER BY name',
    )
  ).map(rowToUserProduct);
}

export async function findUserProductByGtin(
  db: SqlExecutor,
  gtin14: string,
): Promise<UserProductRecord | null> {
  const row = await db.first<UserProductRow>(
    'SELECT * FROM user_products WHERE gtin14 = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1',
    [gtin14],
  );
  return row ? rowToUserProduct(row) : null;
}

export async function findCachedProductByGtin(
  db: SqlExecutor,
  gtin14: string,
): Promise<FoodProduct | null> {
  const row = await db.first<{ data_json: string }>(
    'SELECT data_json FROM product_cache WHERE gtin14 = ? LIMIT 1',
    [gtin14],
  );
  return row ? (JSON.parse(row.data_json) as FoodProduct) : null;
}
