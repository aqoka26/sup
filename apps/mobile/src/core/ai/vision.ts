import type { FoodEntryData, FoodVisionItem, FoodVisionResult } from '@volt/validation';
import type { ApiClient } from '../api/client';
import type { ActionContext } from '../data/actions';

export type VisionMode = 'plate' | 'label';

/** Отправляет фото на распознавание. Фото на сервере не сохраняется. */
export function analyzeFoodPhoto(
  api: ApiClient,
  bytes: Uint8Array<ArrayBuffer>,
  mode: VisionMode,
  note?: string,
): Promise<FoodVisionResult> {
  return api.request<FoodVisionResult>('POST', '/ai/vision/food', {
    rawBody: { bytes, contentType: 'image/jpeg' },
    query: note?.trim() ? { mode, note: note.trim().slice(0, 300) } : { mode },
    // Распознавание занимает 10–40 с (с запасной моделью — дольше).
    timeoutMs: 120_000,
  });
}

interface Macros {
  calories: number | null;
  proteinG: number | null;
  fatG: number | null;
  carbsG: number | null;
}

/** Редактируемый черновик записи из распознанного блюда. null — неизвестно (не ноль). */
export interface VisionDraft extends Macros {
  name: string;
  grams: number | null;
  /** Значения на 100 г с этикетки: при изменении массы КБЖУ пересчитываются по ним. */
  per100: Macros | null;
  /** Исходная оценка модели для масштабирования, если значений на 100 г нет. */
  base: (Macros & { grams: number }) | null;
  source: 'label_ocr' | 'photo_estimate';
  isEstimate: boolean;
  confidence: FoodVisionItem['confidence'];
  calorieRange: { min: number; max: number } | null;
  allergens: string[];
  warnings: string[];
  questions: string[];
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const scale = (v: number | null, k: number) => (v === null ? null : r1(v * k));
const fromVision = (m: FoodVisionItem['nutrition']): Macros | null =>
  m ? { calories: m.calories, proteinG: m.protein, fatG: m.fats, carbsG: m.carbs } : null;

export function draftFromVision(item: FoodVisionItem): VisionDraft {
  const per100 = fromVision(item.nutrition_per_100g);
  const grams = item.portion_grams?.estimated ?? null;
  const portion = fromVision(item.nutrition);
  const macros: Macros =
    per100 && grams !== null
      ? withGrams(per100, grams)
      : (portion ?? { calories: null, proteinG: null, fatG: null, carbsG: null });
  return {
    name: item.brand ? `${item.name} (${item.brand})` : item.name,
    grams,
    ...macros,
    per100,
    base: portion && grams ? { ...portion, grams } : null,
    source: item.source === 'label_ocr' ? 'label_ocr' : 'photo_estimate',
    isEstimate: item.is_estimate || item.source !== 'label_ocr',
    confidence: item.confidence,
    calorieRange: item.calorie_range,
    allergens: item.allergens,
    warnings: item.warnings,
    questions: item.clarifying_questions,
  };
}

function withGrams(per100: Macros, grams: number): Macros {
  const k = grams / 100;
  return {
    calories: scale(per100.calories, k),
    proteinG: scale(per100.proteinG, k),
    fatG: scale(per100.fatG, k),
    carbsG: scale(per100.carbsG, k),
  };
}

/** Новая масса: КБЖУ пересчитываются по значениям на 100 г или пропорционально исходной оценке. */
export function setDraftGrams(d: VisionDraft, grams: number | null): VisionDraft {
  if (grams === null || !(grams > 0)) return { ...d, grams: null };
  if (d.per100) return { ...d, grams, ...withGrams(d.per100, grams) };
  if (d.base) {
    const k = grams / d.base.grams;
    return {
      ...d,
      grams,
      calories: scale(d.base.calories, k),
      proteinG: scale(d.base.proteinG, k),
      fatG: scale(d.base.fatG, k),
      carbsG: scale(d.base.carbsG, k),
    };
  }
  return { ...d, grams };
}

export class VisionDraftError extends Error {}

export function entryFromDraft(
  d: VisionDraft,
  where: { localDate: string; mealTypeId: string },
  at: Date,
): FoodEntryData {
  const name = d.name.trim();
  if (!name) throw new VisionDraftError('Укажи название');
  if (d.calories === null || !(d.calories > 0) || d.calories > 10000)
    throw new VisionDraftError('Укажи калорийность — без неё запись не сохранить');
  for (const v of [d.proteinG, d.fatG, d.carbsG])
    if (v !== null && (v < 0 || v > 1000)) throw new VisionDraftError('Проверь значения БЖУ');
  return {
    localDate: where.localDate,
    mealTypeId: where.mealTypeId,
    productId: null,
    userProductId: null,
    recipeId: null,
    name: name.slice(0, 120),
    amount: d.grams ?? 1,
    unit: d.grams ? 'g' : 'serving',
    calories: d.calories,
    proteinG: d.proteinG,
    fatG: d.fatG,
    carbsG: d.carbsG,
    fiberG: null,
    sugarG: null,
    saltG: null,
    saturatedFatG: null,
    source: d.source,
    isEstimate: d.isEstimate,
    eatenAt: at.toISOString(),
  };
}

export async function saveVisionDrafts(
  ctx: ActionContext,
  drafts: VisionDraft[],
  where: { localDate: string; mealTypeId: string },
): Promise<string[]> {
  const at = ctx.now();
  const entries = drafts.map((d) => entryFromDraft(d, where, at));
  const ids = entries.map(() => ctx.newId());
  await ctx.store.write(async (w) => {
    for (let i = 0; i < entries.length; i++) await w.save('food_entries', ids[i]!, entries[i]!);
  });
  return ids;
}
