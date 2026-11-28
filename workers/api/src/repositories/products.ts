import type {
  AllergenCode,
  CatalogRecipe,
  FoodProduct,
  MealTypeRef,
  NutritionCatalog,
  ProductCategory,
  ProductSource,
  RecipeTag,
} from '@volt/types';
import { OFF_LICENSE, type OffProduct } from '../services/open-food-facts';

interface ProductRow {
  id: string;
  name: string;
  name_en: string | null;
  brand: string | null;
  category: string | null;
  source: ProductSource;
  source_ref: string | null;
  source_license: string | null;
  base_unit: 'g' | 'ml';
  serving_size: number | null;
  serving_label: string | null;
  package_size: number | null;
  density_g_per_ml: number | null;
  ingredients_text: string | null;
  allergens_json: string;
  image_url: string | null;
  fetched_at: string | null;
  updated_at: string;
  calories: number | null;
  protein_g: number | null;
  fat_g: number | null;
  carbs_g: number | null;
  fiber_g: number | null;
  sugar_g: number | null;
  salt_g: number | null;
  saturated_fat_g: number | null;
  barcodes: string | null;
}

const PRODUCT_SELECT = `SELECT p.id, p.name, p.name_en, p.brand, p.category, p.source, p.source_ref, p.source_license,
    p.base_unit, p.serving_size, p.serving_label, p.package_size, p.density_g_per_ml, p.ingredients_text,
    p.allergens_json, p.image_url, p.fetched_at, p.updated_at,
    n.calories, n.protein_g, n.fat_g, n.carbs_g, n.fiber_g, n.sugar_g, n.salt_g, n.saturated_fat_g,
    (SELECT group_concat(b.gtin14) FROM product_barcodes b WHERE b.product_id = p.id) AS barcodes
  FROM products p LEFT JOIN product_nutrition n ON n.product_id = p.id`;

/** Ключ поиска: нижний регистр с учётом кириллицы, ё → е (как в scripts/generate-catalog.mjs). */
export const searchKey = (...parts: (string | null | undefined)[]) =>
  parts
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase('ru')
    .replaceAll('ё', 'е')
    .replace(/\s+/g, ' ')
    .trim();

function parseArray<T>(json: string | null): T[] {
  if (!json) return [];
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

export function rowToProduct(r: ProductRow): FoodProduct {
  return {
    id: r.id,
    name: r.name,
    nameEn: r.name_en,
    brand: r.brand,
    category: r.category as ProductCategory | null,
    source: r.source,
    sourceRef: r.source_ref,
    sourceLicense: r.source_license,
    baseUnit: r.base_unit,
    servingSize: r.serving_size,
    servingLabel: r.serving_label,
    packageSize: r.package_size,
    densityGPerMl: r.density_g_per_ml,
    per100: {
      calories: r.calories,
      proteinG: r.protein_g,
      fatG: r.fat_g,
      carbsG: r.carbs_g,
      fiberG: r.fiber_g,
      sugarG: r.sugar_g,
      saltG: r.salt_g,
      saturatedFatG: r.saturated_fat_g,
    },
    allergens: parseArray<AllergenCode>(r.allergens_json),
    ingredientsText: r.ingredients_text,
    imageUrl: r.image_url,
    barcodes: r.barcodes ? r.barcodes.split(',').sort() : [],
    fetchedAt: r.fetched_at,
    updatedAt: r.updated_at,
  };
}

export async function findProductByGtin(
  db: D1Database,
  gtin14: string,
): Promise<FoodProduct | null> {
  const row = await db
    .prepare(
      `${PRODUCT_SELECT} WHERE p.id = (SELECT product_id FROM product_barcodes WHERE gtin14 = ?) AND p.deleted_at IS NULL AND p.moderation_status = 'approved'`,
    )
    .bind(gtin14)
    .first<ProductRow>();
  return row ? rowToProduct(row) : null;
}

export async function getProduct(db: D1Database, id: string): Promise<FoodProduct | null> {
  const row = await db
    .prepare(`${PRODUCT_SELECT} WHERE p.id = ? AND p.deleted_at IS NULL`)
    .bind(id)
    .first<ProductRow>();
  return row ? rowToProduct(row) : null;
}

/** Поиск по названию и бренду среди одобренных продуктов (каталог + сохранённые из OFF). */
export async function searchProducts(
  db: D1Database,
  query: string,
  limit: number,
): Promise<FoodProduct[]> {
  const like = `%${searchKey(query).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const { results } = await db
    .prepare(
      `${PRODUCT_SELECT}
       WHERE p.deleted_at IS NULL AND p.moderation_status = 'approved'
         AND p.name_search LIKE ?1 ESCAPE '\\'
       ORDER BY (p.source = 'catalog') DESC, length(p.name), p.name LIMIT ?2`,
    )
    .bind(like, limit)
    .all<ProductRow>();
  return results.map(rowToProduct);
}

/** Сохраняет (или обновляет) товар из Open Food Facts вместе с нутриентами и штрихкодом. */
export async function upsertOffProduct(
  db: D1Database,
  gtin14: string,
  off: OffProduct,
  nowIso: string,
): Promise<string> {
  const id = `off_${gtin14}`;
  const n = off.per100;
  await db.batch([
    db
      .prepare(
        `INSERT INTO products (id, name, brand, source, source_ref, source_license, base_unit, serving_size, package_size,
           ingredients_text, allergens_json, image_url, moderation_status, fetched_at, created_at, updated_at, name_search)
         VALUES (?1, ?2, ?3, 'open_food_facts', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'approved', ?12, ?12, ?12, ?13)
         ON CONFLICT (id) DO UPDATE SET name = ?2, brand = ?3, source_ref = ?4, base_unit = ?6, serving_size = ?7,
           package_size = ?8, ingredients_text = ?9, allergens_json = ?10, image_url = ?11, fetched_at = ?12,
           updated_at = ?12, deleted_at = NULL, name_search = ?13`,
      )
      .bind(
        id,
        off.name,
        off.brand,
        off.code,
        OFF_LICENSE,
        off.baseUnit,
        off.servingSize,
        off.packageSize,
        off.ingredientsText,
        JSON.stringify(off.allergens),
        off.imageUrl,
        nowIso,
        searchKey(off.name, off.brand),
      ),
    db
      .prepare(
        `INSERT INTO product_nutrition (product_id, calories, protein_g, fat_g, carbs_g, fiber_g, sugar_g, salt_g, saturated_fat_g)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT (product_id) DO UPDATE SET calories = ?2, protein_g = ?3, fat_g = ?4, carbs_g = ?5,
           fiber_g = ?6, sugar_g = ?7, salt_g = ?8, saturated_fat_g = ?9`,
      )
      .bind(
        id,
        n.calories,
        n.proteinG,
        n.fatG,
        n.carbsG,
        n.fiberG,
        n.sugarG,
        n.saltG,
        n.saturatedFatG,
      ),
    db
      .prepare(
        `INSERT INTO product_barcodes (gtin14, product_id, created_at) VALUES (?, ?, ?)
         ON CONFLICT (gtin14) DO NOTHING`,
      )
      .bind(gtin14, id, nowIso),
  ]);
  return id;
}

/** Обновляет только отметку проверки (товар в OFF не изменился или недоступен для обновления). */
export async function touchProductFetchedAt(db: D1Database, id: string, nowIso: string) {
  await db.prepare('UPDATE products SET fetched_at = ? WHERE id = ?').bind(nowIso, id).run();
}

// ───────────────────────── Каталог питания ─────────────────────────

export async function nutritionCatalogVersion(db: D1Database): Promise<string> {
  const row = await db
    .prepare(
      `SELECT (SELECT count(*) FROM products WHERE source = 'catalog' AND deleted_at IS NULL) AS pr,
              (SELECT coalesce(max(updated_at), '') FROM products WHERE source = 'catalog') AS pr_at,
              (SELECT count(*) FROM recipes WHERE user_id IS NULL AND status = 'published' AND deleted_at IS NULL) AS rc,
              (SELECT coalesce(max(updated_at), '') FROM recipes WHERE user_id IS NULL) AS rc_at`,
    )
    .first<{ pr: number; pr_at: string; rc: number; rc_at: string }>();
  return `${row?.pr ?? 0}.${row?.pr_at ?? ''}.${row?.rc ?? 0}.${row?.rc_at ?? ''}`;
}

export async function loadNutritionCatalog(db: D1Database): Promise<NutritionCatalog> {
  const [version, meals, products, recipes, ingredients] = await Promise.all([
    nutritionCatalogVersion(db),
    db
      .prepare(
        'SELECT id, code, name, sort_order FROM meal_types WHERE user_id IS NULL AND deleted_at IS NULL ORDER BY sort_order',
      )
      .all<{ id: string; code: MealTypeRef['code']; name: string; sort_order: number }>(),
    db
      .prepare(
        `${PRODUCT_SELECT} WHERE p.source = 'catalog' AND p.deleted_at IS NULL AND p.moderation_status = 'approved' ORDER BY p.name`,
      )
      .all<ProductRow>(),
    db
      .prepare(
        `SELECT id, title_ru, description, prep_time_min, difficulty, servings, cooked_yield_g, steps_json,
                substitutions_json, tags_json, allergens_json, updated_at
           FROM recipes WHERE user_id IS NULL AND status = 'published' AND deleted_at IS NULL ORDER BY title_ru`,
      )
      .all<{
        id: string;
        title_ru: string;
        description: string | null;
        prep_time_min: number | null;
        difficulty: CatalogRecipe['difficulty'];
        servings: number;
        cooked_yield_g: number | null;
        steps_json: string;
        substitutions_json: string;
        tags_json: string;
        allergens_json: string;
        updated_at: string;
      }>(),
    db
      .prepare(
        `SELECT i.recipe_id, i.product_id, i.name, i.grams, i.optional FROM recipe_ingredients i
           JOIN recipes r ON r.id = i.recipe_id WHERE r.user_id IS NULL ORDER BY i.recipe_id, i.sort_order`,
      )
      .all<{
        recipe_id: string;
        product_id: string | null;
        name: string;
        grams: number;
        optional: number;
      }>(),
  ]);
  const byRecipe = new Map<string, CatalogRecipe['ingredients']>();
  for (const i of ingredients.results) {
    const list = byRecipe.get(i.recipe_id) ?? [];
    list.push({
      productId: i.product_id,
      name: i.name,
      grams: i.grams,
      optional: i.optional === 1,
    });
    byRecipe.set(i.recipe_id, list);
  }
  return {
    version,
    mealTypes: meals.results.map((m) => ({
      id: m.id,
      code: m.code,
      name: m.name,
      sortOrder: m.sort_order,
    })),
    products: products.results.map(rowToProduct),
    recipes: recipes.results.map(
      (r): CatalogRecipe => ({
        id: r.id,
        title: r.title_ru,
        description: r.description,
        prepTimeMin: r.prep_time_min,
        difficulty: r.difficulty,
        servings: r.servings,
        cookedYieldG: r.cooked_yield_g,
        steps: parseArray<string>(r.steps_json),
        substitutions: parseArray<string>(r.substitutions_json),
        tags: parseArray<RecipeTag>(r.tags_json),
        allergens: parseArray<AllergenCode>(r.allergens_json),
        ingredients: byRecipe.get(r.id) ?? [],
        updatedAt: r.updated_at,
      }),
    ),
  };
}
