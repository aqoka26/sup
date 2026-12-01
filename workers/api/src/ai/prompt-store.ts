import type { PromptKey } from '@volt/prompts';

/** Активные версии системных промптов из админ-панели; отсутствующий ключ — встроенный промпт. */
export type PromptOverrides = Partial<Record<PromptKey, string>>;

let cache: { at: number; value: PromptOverrides } | null = null;
const TTL_MS = 30_000;

/** Сбрасывает кэш изолята после изменения в панели (другие изоляты обновятся за 30 с). */
export const invalidatePrompts = () => {
  cache = null;
};

export async function activePrompts(db: D1Database, now = Date.now()): Promise<PromptOverrides> {
  if (cache && now - cache.at < TTL_MS) return cache.value;
  const { results } = await db
    .prepare('SELECT prompt_key, content FROM ai_prompt_versions WHERE is_active = 1')
    .all<{ prompt_key: PromptKey; content: string }>();
  const value: PromptOverrides = {};
  for (const r of results) value[r.prompt_key] = r.content;
  cache = { at: now, value };
  return value;
}
