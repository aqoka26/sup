export interface FoodEstimate {
  name: string;
  portion_grams: number;
  calories: number;
  protein: number;
  fats: number;
  carbs: number;
  confidence: 'high' | 'medium' | 'low';
}

/** JSON schema handed to Gemini so the vision answer is always machine-readable. */
export const FOOD_ESTIMATE_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    portion_grams: { type: 'number' },
    calories: { type: 'number' },
    protein: { type: 'number' },
    fats: { type: 'number' },
    carbs: { type: 'number' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
  },
  required: ['name', 'portion_grams', 'calories', 'protein', 'fats', 'carbs', 'confidence'],
};

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : 0;
};

/**
 * Parse the model's answer. Tolerates a ```json fence or leading prose even though
 * the prompt forbids it, then normalizes numbers.
 */
export function parseFoodEstimate(raw: string): FoodEstimate {
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('В ответе модели нет JSON');
  const obj = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;

  const confidence = String(obj.confidence ?? '').toLowerCase();
  return {
    name: String(obj.name ?? 'Блюдо').trim() || 'Блюдо',
    portion_grams: num(obj.portion_grams) || 100,
    calories: num(obj.calories),
    protein: num(obj.protein),
    fats: num(obj.fats),
    carbs: num(obj.carbs),
    confidence: confidence === 'high' || confidence === 'low' ? confidence : 'medium',
  };
}
