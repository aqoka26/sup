import type { FridgeProduct, FridgeRecipe, ProgressReport } from '@volt/validation';
import type { ApiClient } from '../api/client';
import { AI_TASK_TIMEOUT_MS } from './plans';

export interface FridgeAnalysis {
  products: FridgeProduct[];
  recipes: (FridgeRecipe & { fitsRemaining: boolean | null })[];
  notes: string | null;
  remaining: { calories: number | null; proteinG: number | null } | null;
  warnings: string[];
}

/** Фото холодильника → продукты (неуверенные помечены) и рецепты. Фото не хранится. */
export const analyzeFridgePhoto = (api: ApiClient, bytes: Uint8Array<ArrayBuffer>) =>
  api.request<FridgeAnalysis>('POST', '/ai/fridge/photo', {
    rawBody: { bytes, contentType: 'image/jpeg' },
    timeoutMs: AI_TASK_TIMEOUT_MS,
  });

/** Подтверждённый список → рецепты только из него. */
export const fridgeRecipes = (api: ApiClient, products: string[], wishes?: string) =>
  api.post<FridgeAnalysis>(
    '/ai/fridge/list',
    { products, ...(wishes?.trim() ? { wishes: wishes.trim() } : {}) },
    { timeoutMs: AI_TASK_TIMEOUT_MS },
  );

/** Добавляет продукты из текста (через запятую или с новой строки) без дублей. */
export function mergeProducts(current: string[], text: string): string[] {
  const seen = new Set(current.map((p) => p.toLowerCase()));
  const out = [...current];
  for (const raw of text.split(/[,;\n]/)) {
    const name = raw.trim().replace(/\s+/g, ' ').slice(0, 80);
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out.slice(0, 40);
}

export interface ProgressData {
  period: { from: string; to: string; days: number };
  weight: {
    measurements: number;
    first: number | null;
    last: number | null;
    change: number | null;
    perWeek: number | null;
  };
  waist: { first: number | null; last: number | null; change: number | null };
  training: {
    workouts: number;
    workingSets: number;
    tonnageKg: number;
    personalRecords: number;
    avgDifficulty: number | null;
    tonnageFirstHalf: number;
    tonnageSecondHalf: number;
  };
  nutrition: {
    daysLogged: number;
    avgCalories: number | null;
    avgProteinG: number | null;
    targetCalories: number | null;
    targetProteinG: number | null;
  };
  recovery: {
    nightsLogged: number;
    avgSleepMinutes: number | null;
    avgReadiness: number | null;
  } | null;
}

export interface ProgressReportResult {
  data: ProgressData;
  report: ProgressReport;
  suggestedCalories: number | null;
}

export const progressReport = (api: ApiClient, periodDays: 7 | 30 | 90) =>
  api.post<ProgressReportResult>(
    '/ai/progress/report',
    { periodDays },
    { timeoutMs: AI_TASK_TIMEOUT_MS },
  );

export const SUFFICIENCY_TEXT: Record<ProgressReport['dataSufficiency'], string> = {
  sufficient: 'Данных достаточно для выводов',
  limited: 'Данных мало — выводы предварительные',
  insufficient: 'Данных недостаточно для выводов',
};
