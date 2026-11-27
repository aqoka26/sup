import type { Macros } from './nutrition';

/** What the "add product" screen receives (serialized into a route param). */
export interface FoodDraft {
  name: string;
  brand?: string;
  barcode?: string;
  imageUrl?: string;
  per100g: Macros;
  defaultGrams: number;
  source: 'openfoodfacts' | 'ai_vision' | 'recipe' | 'manual';
  confidence?: 'high' | 'medium' | 'low';
}

export const encodeDraft = (d: FoodDraft) => JSON.stringify(d);

export function decodeDraft(raw: string | string[] | undefined): FoodDraft | null {
  if (!raw) return null;
  try {
    return JSON.parse(Array.isArray(raw) ? raw[0] : raw) as FoodDraft;
  } catch {
    return null;
  }
}

/** Gemini returns totals for the portion; convert to per-100g so the slider can rescale. */
export function perHundredFromPortion(m: Macros, grams: number): Macros {
  const g = grams > 0 ? grams : 100;
  const k = 100 / g;
  const r = (v: number) => Math.round(v * k * 10) / 10;
  return { calories: Math.round(m.calories * k), protein: r(m.protein), fats: r(m.fats), carbs: r(m.carbs) };
}
