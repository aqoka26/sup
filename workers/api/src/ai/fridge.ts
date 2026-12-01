import type { PromptOverrides } from './prompt-store';
import { contextBlock, FRIDGE_ANALYZER } from '@volt/prompts';
import { fridgeResultSchema, type FridgeRecipe, type FridgeResult } from '@volt/validation';
import { ApiError } from '../errors';
import type { CoachContext } from './context';
import type { GeminiClient, GeminiPart, UsageMetadata } from './gemini';
import { generateStructured } from './structured';
import { toBase64 } from './vision';

const S = { type: 'STRING' };
const SN = { type: 'STRING', nullable: true };
const N = { type: 'NUMBER' };
const list = (items: Record<string, unknown>) => ({ type: 'ARRAY', items });
const obj = (properties: Record<string, unknown>) => ({
  type: 'OBJECT',
  properties,
  required: Object.keys(properties),
});

export const FRIDGE_RESPONSE_SCHEMA = obj({
  products: list(
    obj({
      name: S,
      quantity: SN,
      confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
      needsConfirmation: { type: 'BOOLEAN' },
    }),
  ),
  recipes: list(
    obj({
      meal: { type: 'STRING', enum: ['breakfast', 'lunch', 'dinner', 'snack'] },
      name: S,
      ingredients: list(obj({ name: S, grams: N })),
      missingIngredients: list(S),
      steps: list(S),
      timeMin: { type: 'INTEGER', nullable: true },
      calories: N,
      proteinG: N,
      fatG: N,
      carbsG: N,
    }),
  ),
  notes: SN,
});

export type FridgeAnalysis = Omit<FridgeResult, 'recipes'> & {
  recipes: (FridgeRecipe & { fitsRemaining: boolean | null })[];
  remaining: { calories: number | null; proteinG: number | null } | null;
  warnings: string[];
};

const stem = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .slice(0, Math.max(3, s.trim().length - 2));

/**
 * Проверка ответа: схема, аллергены (такие рецепты убираются, а не показываются с оговоркой),
 * согласованность калорий с БЖУ и соответствие остатку дневной нормы. Если список продуктов
 * подтвердил пользователь, он и возвращается как есть — модель его не переписывает.
 */
export function validateFridge(
  raw: unknown,
  ctx: Pick<CoachContext, 'allergies' | 'remaining_macros'>,
  confirmed: string[] | null,
): FridgeAnalysis {
  const parsed = fridgeResultSchema.safeParse(raw);
  if (!parsed.success)
    throw new ApiError('AI_UNAVAILABLE', 'Ответ модели не прошёл проверку, попробуй ещё раз');
  const r = parsed.data;
  const allergens = ctx.allergies.map((a) => a.trim()).filter((a) => a.length >= 3);
  const warnings: string[] = [];
  const remaining = ctx.remaining_macros
    ? { calories: ctx.remaining_macros.calories, proteinG: ctx.remaining_macros.protein_g }
    : null;
  const recipes = r.recipes.flatMap((x) => {
    const names = [x.name, ...x.ingredients.map((i) => i.name), ...x.missingIngredients];
    const hit = allergens.find((a) => names.some((n) => n.toLowerCase().includes(stem(a))));
    if (hit) {
      warnings.push(`Рецепт «${x.name}» убран: в нём аллерген «${hit}»`);
      return [];
    }
    const fromMacros = 4 * x.proteinG + 4 * x.carbsG + 9 * x.fatG;
    const calories =
      fromMacros > 0 && Math.abs(fromMacros - x.calories) / fromMacros > 0.2
        ? Math.round(fromMacros)
        : Math.round(x.calories);
    const fitsRemaining =
      remaining?.calories !== null && remaining?.calories !== undefined
        ? calories <= Math.max(0, remaining.calories) * 1.1
        : null;
    return [{ ...x, calories, fitsRemaining }];
  });
  const products = confirmed
    ? confirmed.map((name) => ({
        name,
        quantity: null,
        confidence: 'high' as const,
        needsConfirmation: false,
      }))
    : r.products.map((p) => ({
        ...p,
        // Неуверенно распознанное всегда требует подтверждения пользователем.
        needsConfirmation: p.needsConfirmation || p.confidence !== 'high',
      }));
  if (!recipes.length && r.recipes.length)
    warnings.push('Все предложенные рецепты содержали аллергены — попробуй ещё раз');
  return { products, recipes, notes: r.notes, remaining, warnings };
}

export async function analyzeFridge(opts: {
  client: GeminiClient;
  models: string[];
  prompts?: PromptOverrides;
  context: CoachContext;
  image: { bytes: Uint8Array; mimeType: string } | null;
  products: string[] | null;
  wishes: string | null;
}): Promise<FridgeAnalysis & { usage: UsageMetadata | undefined }> {
  const task = {
    mode: opts.image ? 'photo' : 'confirmed_list',
    confirmed_products: opts.products,
    remaining_macros: opts.context.remaining_macros,
    wishes: opts.wishes,
  };
  const parts: GeminiPart[] = [
    ...(opts.image
      ? [{ inlineData: { mimeType: opts.image.mimeType, data: toBase64(opts.image.bytes) } }]
      : []),
    {
      text: `Задание (данные): ${JSON.stringify(task).replace(/</g, '\\u003c')}
${opts.image ? 'Перечисли видимые продукты.' : 'Продукты подтверждены пользователем — используй только их и базовые специи, масло, соль.'} Предложи 2–4 рецепта.`,
    },
  ];
  const out = await generateStructured({
    client: opts.client,
    models: opts.models,
    system: `${opts.prompts?.FRIDGE_ANALYZER ?? FRIDGE_ANALYZER}\n\n${contextBlock(opts.context)}`,
    parts,
    schema: FRIDGE_RESPONSE_SCHEMA,
    temperature: 0.4,
    maxOutputTokens: 8192,
    timeoutMs: 75_000,
  });
  return { ...validateFridge(out.json, opts.context, opts.products), usage: out.usage };
}
