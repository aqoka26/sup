import type { CatalogProgram } from '@volt/types';
import type { AiMealPlan, AiProgramDraft, FoodEntryData } from '@volt/validation';
import type { ApiClient } from '../api/client';
import type { ActionContext } from '../data/actions';
import type { SqlDatabase, SqlExecutor } from '../db/types';

/** Генерация идёт 15–60 с; сервер сам ограничивает ожидание модели. */
export const AI_TASK_TIMEOUT_MS = 150_000;

/** Программа пользователя: формат каталога плюс признак владельца. */
export type UserProgram = CatalogProgram & { owner: 'user'; updatedAt: string };

export interface ProgramDraftResult {
  draft: AiProgramDraft;
  /** Упражнения, которые модель предложила, но которых нет в доступном каталоге (удалены). */
  dropped: string[];
  exerciseNames: Record<string, string>;
}

export interface MealPlanResult {
  plan: AiMealPlan;
  dayTotals: {
    day: number;
    calories: number;
    proteinG: number;
    fatG: number;
    carbsG: number;
    calorieDeviation: number | null;
    proteinShare: number | null;
  }[];
  shoppingList: { name: string; grams: number }[];
  target: { calories: number; proteinG: number; fatG: number; carbsG: number } | null;
  warnings: string[];
}

export const generateProgramDraft = (
  api: ApiClient,
  req: { daysPerWeek?: number; sessionMin?: number; goalType?: string; wishes?: string },
) => api.post<ProgramDraftResult>('/ai/plans/workout', req, { timeoutMs: AI_TASK_TIMEOUT_MS });

/** Сохраняет программу на сервере и сразу кладёт её в локальный кэш (видна без синхронизации). */
export async function saveProgramDraft(
  api: ApiClient,
  db: SqlDatabase,
  draft: AiProgramDraft,
): Promise<UserProgram> {
  const program = await api.post<UserProgram>('/ai/programs', { draft });
  await cacheUserPrograms(db, [program], false);
  return program;
}

export async function deleteUserProgram(
  api: ApiClient,
  db: SqlExecutor,
  id: string,
): Promise<void> {
  await api.request('DELETE', `/ai/programs/${id}`);
  await db.run("DELETE FROM program_cache WHERE id = ? AND owner = 'user'", [id]);
}

/** Полное обновление списка своих программ (при синхронизации). */
export async function refreshUserPrograms(api: ApiClient, db: SqlDatabase): Promise<boolean> {
  const { items } = await api.get<{ items: UserProgram[] }>('/ai/programs');
  return cacheUserPrograms(db, items, true);
}

async function cacheUserPrograms(
  db: SqlDatabase,
  items: UserProgram[],
  replaceAll: boolean,
): Promise<boolean> {
  const before = await db.all<{ id: string; data_json: string }>(
    "SELECT id, data_json FROM program_cache WHERE owner = 'user'",
  );
  const same =
    replaceAll &&
    before.length === items.length &&
    items.every((p) => before.some((b) => b.id === p.id && b.data_json === JSON.stringify(p)));
  if (same) return false;
  await db.transaction(async (tx) => {
    if (replaceAll) await tx.run("DELETE FROM program_cache WHERE owner = 'user'");
    for (const p of items)
      await tx.run(
        "INSERT OR REPLACE INTO program_cache (id, data_json, sort_name, owner) VALUES (?, ?, ?, 'user')",
        [p.id, JSON.stringify(p), p.name],
      );
  });
  return true;
}

export const isUserProgram = (p: CatalogProgram): p is UserProgram =>
  (p as Partial<UserProgram>).owner === 'user';

export const generateMealPlan = (
  api: ApiClient,
  req: { days: number; mealsPerDay?: number; wishes?: string },
) => api.post<MealPlanResult>('/ai/plans/meal', req, { timeoutMs: AI_TASK_TIMEOUT_MS });

const PLAN_KEY = 'ai_meal_plan';

/** Последнее меню хранится локально, чтобы к нему можно было вернуться без нового запроса. */
export async function saveLastMealPlan(db: SqlExecutor, plan: MealPlanResult): Promise<void> {
  await db.run('INSERT OR REPLACE INTO reference_cache (key, data_json) VALUES (?, ?)', [
    PLAN_KEY,
    JSON.stringify(plan),
  ]);
}

export async function loadLastMealPlan(db: SqlExecutor): Promise<MealPlanResult | null> {
  const r = await db.first<{ data_json: string }>(
    'SELECT data_json FROM reference_cache WHERE key = ?',
    [PLAN_KEY],
  );
  return r ? (JSON.parse(r.data_json) as MealPlanResult) : null;
}

type PlanMeal = Pick<
  AiMealPlan['days'][number]['meals'][number],
  'meal' | 'name' | 'calories' | 'proteinG' | 'fatG' | 'carbsG'
>;

/** Блюдо из меню → запись дневника (порция; значения — расчёт модели, помечены как оценка). */
export function entryFromPlanMeal(m: PlanMeal, localDate: string, at: Date): FoodEntryData {
  return {
    localDate,
    mealTypeId: `meal-${m.meal}`,
    productId: null,
    userProductId: null,
    recipeId: null,
    name: m.name.slice(0, 120),
    amount: 1,
    unit: 'serving',
    calories: Math.round(m.calories),
    proteinG: m.proteinG,
    fatG: m.fatG,
    carbsG: m.carbsG,
    fiberG: null,
    sugarG: null,
    saltG: null,
    saturatedFatG: null,
    source: 'recipe',
    isEstimate: true,
    eatenAt: at.toISOString(),
  };
}

export async function logPlanMeal(
  ctx: ActionContext,
  m: PlanMeal,
  localDate: string,
): Promise<string> {
  const id = ctx.newId();
  await ctx.store.save('food_entries', id, entryFromPlanMeal(m, localDate, ctx.now()));
  return id;
}
