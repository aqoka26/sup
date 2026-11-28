import {
  addDays,
  nutrientsForAmount,
  sumNutrients,
  toLocalDate,
  UnitConversionError,
} from '@volt/calculations';
import type { FoodUnit, NutrientsFull } from '@volt/types';
import type { FoodEntryData } from '@volt/validation';
import type { ActionContext } from '../data/actions';
import type { Versioned } from '../data/queries';
import type { SqlExecutor } from '../db/types';
import { rowToData } from '../sync/entities';
import { getFoodItem, type FoodItem, type FoodRef } from './catalog';

export type FoodEntryRecord = FoodEntryData & Versioned;
export type EntryUnit = FoodEntryData['unit'];

const NUTRIENT_KEYS = [
  'calories',
  'proteinG',
  'fatG',
  'carbsG',
  'fiberG',
  'sugarG',
  'saltG',
  'saturatedFatG',
] as const satisfies readonly (keyof NutrientsFull)[];

export class DiaryError extends Error {
  constructor(
    readonly code: 'ENTRY_NOT_FOUND' | 'FOOD_NOT_FOUND' | 'AMOUNT_INVALID',
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'DiaryError';
  }
}

export function refOfEntry(e: FoodEntryData): FoodRef | null {
  if (e.userProductId) return { kind: 'user_product', id: e.userProductId };
  if (e.recipeId) return { kind: 'recipe', id: e.recipeId };
  if (e.productId) return { kind: 'product', id: e.productId };
  return null;
}

function sourceFor(item: FoodItem): FoodEntryData['source'] {
  if (item.source === 'recipe') return 'recipe';
  if (item.source === 'user') return 'user_input';
  return 'database';
}

function refColumns(ref: FoodRef) {
  return {
    productId: ref.kind === 'product' ? ref.id : null,
    userProductId: ref.kind === 'user_product' ? ref.id : null,
    recipeId: ref.kind === 'recipe' ? ref.id : null,
  };
}

/** Снимок пищевой ценности записи (сохраняется в записи — история не меняется при правке каталога). */
export function entryNutrients(item: FoodItem, amount: number, unit: FoodUnit): NutrientsFull {
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000)
    throw new DiaryError('AMOUNT_INVALID', 'Укажи количество больше нуля');
  return nutrientsForAmount(item, amount, unit).nutrients;
}

/** Единицы, в которых можно указать количество этого продукта (без выдуманной плотности). */
export function unitsFor(item: FoodItem): FoodUnit[] {
  const units: FoodUnit[] = [item.baseUnit];
  if (item.baseUnit === 'g' && item.densityGPerMl) units.push('ml');
  if (item.baseUnit === 'ml' && item.densityGPerMl) units.push('g');
  if (item.servingSize) units.push('serving');
  return units;
}

export interface LogFoodInput {
  item: FoodItem;
  amount: number;
  unit: FoodUnit;
  mealTypeId: string;
  localDate: string;
}

export async function logFood(ctx: ActionContext, input: LogFoodInput): Promise<string> {
  const n = entryNutrients(input.item, input.amount, input.unit);
  const id = ctx.newId();
  const at = ctx.now();
  await ctx.store.write(async (w) => {
    await w.save('food_entries', id, {
      localDate: input.localDate,
      mealTypeId: input.mealTypeId,
      ...refColumns(input.item.ref),
      name: input.item.brand ? `${input.item.name} (${input.item.brand})` : input.item.name,
      amount: input.amount,
      unit: input.unit,
      ...n,
      source: sourceFor(input.item),
      isEstimate: false,
      eatenAt: at.toISOString(),
    } satisfies FoodEntryData);
    if (input.item.ref.kind === 'product')
      await w.tx.run('UPDATE product_cache SET last_used_at = ? WHERE id = ?', [
        at.toISOString(),
        input.item.ref.id,
      ]);
  });
  return id;
}

export interface QuickAddInput {
  name?: string;
  calories: number;
  proteinG?: number | null;
  fatG?: number | null;
  carbsG?: number | null;
  mealTypeId: string;
  localDate: string;
}

/** Быстрое добавление калорий вручную (без продукта). Неуказанные БЖУ остаются неизвестными. */
export async function quickAdd(ctx: ActionContext, input: QuickAddInput): Promise<string> {
  if (!Number.isFinite(input.calories) || input.calories <= 0 || input.calories > 10000)
    throw new DiaryError('AMOUNT_INVALID', 'Калории должны быть от 1 до 10 000');
  const id = ctx.newId();
  await ctx.store.save('food_entries', id, {
    localDate: input.localDate,
    mealTypeId: input.mealTypeId,
    productId: null,
    userProductId: null,
    recipeId: null,
    name: input.name?.trim() || 'Быстрое добавление',
    amount: Math.round(input.calories),
    unit: 'kcal_quick',
    calories: Math.round(input.calories),
    proteinG: input.proteinG ?? null,
    fatG: input.fatG ?? null,
    carbsG: input.carbsG ?? null,
    fiberG: null,
    sugarG: null,
    saltG: null,
    saturatedFatG: null,
    source: 'quick_add',
    isEstimate: false,
    eatenAt: ctx.now().toISOString(),
  } satisfies FoodEntryData);
  return id;
}

interface EntryRow extends Record<string, unknown> {
  id: string;
  version: number;
  sync_status: string;
}

const toRecord = (r: EntryRow): FoodEntryRecord => ({
  ...(rowToData('food_entries', r) as FoodEntryData),
  id: r.id,
  version: r.version,
  syncStatus: r.sync_status,
});

export async function getEntry(db: SqlExecutor, id: string): Promise<FoodEntryRecord | null> {
  const row = await db.first<EntryRow>(
    'SELECT * FROM food_entries WHERE id = ? AND deleted_at IS NULL',
    [id],
  );
  return row ? toRecord(row) : null;
}

export async function listDayEntries(
  db: SqlExecutor,
  localDate: string,
): Promise<FoodEntryRecord[]> {
  const rows = await db.all<EntryRow>(
    'SELECT * FROM food_entries WHERE local_date = ? AND deleted_at IS NULL ORDER BY eaten_at, updated_at',
    [localDate],
  );
  return rows.map(toRecord);
}

/**
 * Изменение количества. Пищевая ценность пересчитывается по продукту; если продукта больше нет
 * (или это быстрое добавление), значения масштабируются пропорционально в той же единице.
 */
export async function updateEntryAmount(
  ctx: ActionContext,
  id: string,
  amount: number,
  unit: EntryUnit,
): Promise<void> {
  const entry = await getEntry(ctx.store.db, id);
  if (!entry) throw new DiaryError('ENTRY_NOT_FOUND');
  if (!Number.isFinite(amount) || amount <= 0) throw new DiaryError('AMOUNT_INVALID');
  const ref = refOfEntry(entry);
  const item = ref ? await getFoodItem(ctx.store.db, ref) : null;
  let n: NutrientsFull;
  if (item && unit !== 'kcal_quick') {
    n = entryNutrients(item, amount, unit);
  } else {
    if (unit !== entry.unit || entry.amount <= 0)
      throw new UnitConversionError('serving_size_unknown', 'Единицу этой записи изменить нельзя');
    const k = amount / entry.amount;
    n = Object.fromEntries(
      NUTRIENT_KEYS.map((key) => {
        const v = entry[key];
        return [key, v == null ? null : Math.round(v * k * 10) / 10];
      }),
    ) as unknown as NutrientsFull;
    if (n.calories !== null) n.calories = Math.round(n.calories);
  }
  await ctx.store.patch('food_entries', id, { amount, unit, ...n });
}

export async function moveEntry(
  ctx: ActionContext,
  id: string,
  to: { localDate?: string; mealTypeId?: string },
): Promise<void> {
  if (!(await getEntry(ctx.store.db, id))) throw new DiaryError('ENTRY_NOT_FOUND');
  await ctx.store.patch('food_entries', id, {
    ...(to.localDate ? { localDate: to.localDate } : {}),
    ...(to.mealTypeId ? { mealTypeId: to.mealTypeId } : {}),
  });
}

function copyData(e: FoodEntryRecord, localDate: string, mealTypeId: string, at: Date) {
  const { id: _id, version: _v, syncStatus: _s, ...data } = e;
  return { ...data, localDate, mealTypeId, eatenAt: at.toISOString() } satisfies FoodEntryData;
}

export async function copyEntry(
  ctx: ActionContext,
  id: string,
  to: { localDate: string; mealTypeId: string },
): Promise<string> {
  const entry = await getEntry(ctx.store.db, id);
  if (!entry) throw new DiaryError('ENTRY_NOT_FOUND');
  const newId = ctx.newId();
  await ctx.store.save(
    'food_entries',
    newId,
    copyData(entry, to.localDate, to.mealTypeId, ctx.now()),
  );
  return newId;
}

export async function deleteEntry(ctx: ActionContext, id: string): Promise<void> {
  await ctx.store.remove('food_entries', id);
}

/**
 * Повтор рациона: копирует записи дня (или одного приёма пищи) на другую дату.
 * Возвращает число скопированных записей.
 */
export async function copyDay(
  ctx: ActionContext,
  input: { fromDate: string; toDate: string; mealTypeId?: string },
): Promise<number> {
  const entries = (await listDayEntries(ctx.store.db, input.fromDate)).filter(
    (e) => !input.mealTypeId || e.mealTypeId === input.mealTypeId,
  );
  if (entries.length === 0) return 0;
  const at = ctx.now();
  await ctx.store.write(async (w) => {
    for (const e of entries)
      await w.save('food_entries', ctx.newId(), copyData(e, input.toDate, e.mealTypeId, at));
  });
  return entries.length;
}

export const yesterdayOf = (ctx: ActionContext) =>
  addDays(toLocalDate(ctx.now(), ctx.timeZone), -1);

// ───────────────────────── Итоги ─────────────────────────

export interface NutritionTotals {
  total: NutrientsFull;
  /** Нутриенты, известные не для всех записей (сумма — нижняя оценка). */
  partial: Partial<Record<keyof NutrientsFull, boolean>>;
  /** Число записей. */
  count: number;
}

export function totalsOf(entries: readonly FoodEntryData[]): NutritionTotals {
  const { total, partial } = sumNutrients(entries);
  return {
    total: {
      calories: total.calories,
      proteinG: total.proteinG,
      fatG: total.fatG,
      carbsG: total.carbsG,
      fiberG: total.fiberG ?? null,
      sugarG: total.sugarG ?? null,
      saltG: total.saltG ?? null,
      saturatedFatG: total.saturatedFatG ?? null,
    },
    partial,
    count: entries.length,
  };
}

export interface MealGroup {
  mealTypeId: string;
  entries: FoodEntryRecord[];
  totals: NutritionTotals;
}

export function groupByMeal(
  entries: readonly FoodEntryRecord[],
  mealTypeIds: readonly string[],
): MealGroup[] {
  const ids = [...mealTypeIds, ...new Set(entries.map((e) => e.mealTypeId))].filter(
    (v, i, a) => a.indexOf(v) === i,
  );
  return ids.map((mealTypeId) => {
    const list = entries.filter((e) => e.mealTypeId === mealTypeId);
    return { mealTypeId, entries: list, totals: totalsOf(list) };
  });
}

export interface DaySummary {
  localDate: string;
  calories: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  entries: number;
}

/** Итоги по дням за неделю, заканчивающуюся endDate (включительно), и средние по дням с записями. */
export async function weekSummary(
  db: SqlExecutor,
  endDate: string,
): Promise<{ days: DaySummary[]; average: Omit<DaySummary, 'localDate' | 'entries'> | null }> {
  const start = addDays(endDate, -6);
  const rows = await db.all<{
    local_date: string;
    cal: number;
    p: number;
    f: number;
    c: number;
    n: number;
  }>(
    `SELECT local_date, coalesce(sum(calories), 0) AS cal, coalesce(sum(protein_g), 0) AS p,
            coalesce(sum(fat_g), 0) AS f, coalesce(sum(carbs_g), 0) AS c, count(*) AS n
       FROM food_entries WHERE deleted_at IS NULL AND local_date BETWEEN ? AND ?
       GROUP BY local_date`,
    [start, endDate],
  );
  const byDate = new Map(rows.map((r) => [r.local_date, r]));
  const days: DaySummary[] = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(start, i);
    const r = byDate.get(d);
    days.push({
      localDate: d,
      calories: Math.round(r?.cal ?? 0),
      proteinG: Math.round((r?.p ?? 0) * 10) / 10,
      fatG: Math.round((r?.f ?? 0) * 10) / 10,
      carbsG: Math.round((r?.c ?? 0) * 10) / 10,
      entries: r?.n ?? 0,
    });
  }
  const logged = days.filter((d) => d.entries > 0);
  const avg = (k: 'calories' | 'proteinG' | 'fatG' | 'carbsG') =>
    Math.round((logged.reduce((s, d) => s + d[k], 0) / logged.length) * 10) / 10;
  return {
    days,
    average: logged.length
      ? {
          calories: Math.round(avg('calories')),
          proteinG: avg('proteinG'),
          fatG: avg('fatG'),
          carbsG: avg('carbsG'),
        }
      : null,
  };
}

/** Недавние продукты и рецепты (по последним записям дневника), без повторов. */
export async function recentFoods(db: SqlExecutor, limit = 20): Promise<FoodItem[]> {
  const rows = await db.all<{
    product_id: string | null;
    user_product_id: string | null;
    recipe_id: string | null;
  }>(
    `SELECT product_id, user_product_id, recipe_id, max(eaten_at) AS last
       FROM food_entries
      WHERE deleted_at IS NULL AND (product_id IS NOT NULL OR user_product_id IS NOT NULL OR recipe_id IS NOT NULL)
      GROUP BY product_id, user_product_id, recipe_id ORDER BY last DESC LIMIT ?`,
    [limit],
  );
  const items: FoodItem[] = [];
  for (const r of rows) {
    const ref: FoodRef | null = r.user_product_id
      ? { kind: 'user_product', id: r.user_product_id }
      : r.recipe_id
        ? { kind: 'recipe', id: r.recipe_id }
        : r.product_id
          ? { kind: 'product', id: r.product_id }
          : null;
    const item = ref ? await getFoodItem(db, ref) : null;
    if (item) items.push(item);
  }
  return items;
}

// ───────────────────────── Сохранённые блюда ─────────────────────────

export interface SavedMealItem {
  ref: FoodRef | null;
  name: string;
  amount: number;
  unit: EntryUnit;
  /** Снимок нутриентов на случай, если продукта больше нет в каталоге. */
  nutrients: NutrientsFull;
}

export interface SavedMeal {
  id: string;
  name: string;
  items: SavedMealItem[];
  createdAt: string;
}

export async function saveMealFromEntries(
  ctx: ActionContext,
  name: string,
  entries: readonly FoodEntryRecord[],
): Promise<string> {
  const title = name.trim();
  if (!title || entries.length === 0)
    throw new DiaryError('AMOUNT_INVALID', 'Нужно название и хотя бы одна позиция');
  const items: SavedMealItem[] = entries.map((e) => ({
    ref: refOfEntry(e),
    name: e.name,
    amount: e.amount,
    unit: e.unit,
    nutrients: Object.fromEntries(NUTRIENT_KEYS.map((k) => [k, e[k]])) as unknown as NutrientsFull,
  }));
  const id = ctx.newId();
  await ctx.store.db.run(
    'INSERT INTO saved_meals (id, name, items_json, created_at) VALUES (?, ?, ?, ?)',
    [id, title.slice(0, 120), JSON.stringify(items), ctx.now().toISOString()],
  );
  return id;
}

export async function listSavedMeals(db: SqlExecutor): Promise<SavedMeal[]> {
  const rows = await db.all<{ id: string; name: string; items_json: string; created_at: string }>(
    'SELECT * FROM saved_meals ORDER BY created_at DESC',
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    items: JSON.parse(r.items_json) as SavedMealItem[],
    createdAt: r.created_at,
  }));
}

export async function deleteSavedMeal(db: SqlExecutor, id: string): Promise<void> {
  await db.run('DELETE FROM saved_meals WHERE id = ?', [id]);
}

/** Добавляет все позиции сохранённого блюда в приём пищи. Значения пересчитываются по каталогу. */
export async function logSavedMeal(
  ctx: ActionContext,
  mealId: string,
  to: { localDate: string; mealTypeId: string },
): Promise<number> {
  const meal = (await listSavedMeals(ctx.store.db)).find((m) => m.id === mealId);
  if (!meal) throw new DiaryError('ENTRY_NOT_FOUND');
  const resolved: FoodEntryData[] = [];
  const at = ctx.now().toISOString();
  for (const it of meal.items) {
    const item = it.ref ? await getFoodItem(ctx.store.db, it.ref) : null;
    const n =
      item && it.unit !== 'kcal_quick' ? entryNutrients(item, it.amount, it.unit) : it.nutrients;
    resolved.push({
      localDate: to.localDate,
      mealTypeId: to.mealTypeId,
      // Ссылку сохраняем, только если продукт ещё существует (иначе сервер отклонит запись).
      ...(item ? refColumns(item.ref) : { productId: null, userProductId: null, recipeId: null }),
      name: it.name,
      amount: it.amount,
      unit: it.unit,
      ...n,
      source: item ? sourceFor(item) : it.unit === 'kcal_quick' ? 'quick_add' : 'user_input',
      isEstimate: false,
      eatenAt: at,
    });
  }
  await ctx.store.write(async (w) => {
    for (const data of resolved) await w.save('food_entries', ctx.newId(), data);
  });
  return resolved.length;
}
