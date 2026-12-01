import { ApiError } from '../errors';
import { GeminiError, type GeminiClient, type GeminiPart, type UsageMetadata } from './gemini';

export const STRUCTURED_TIMEOUT_MS = 60_000;

/**
 * Генерация JSON по схеме (Structured Output) с запасными моделями: если модель перегружена
 * (429/500/503) или не ответила за отведённое время, пробуем следующую. Возвращает разобранный JSON —
 * проверку схемой Zod и бизнес-ограничений делает вызывающий код.
 */
export async function generateStructured(opts: {
  client: GeminiClient;
  models: string[];
  system: string;
  parts: GeminiPart[];
  schema: Record<string, unknown>;
  maxOutputTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ json: unknown; usage: UsageMetadata | undefined; model: string }> {
  let lastErr: unknown;
  for (const model of opts.models) {
    try {
      const res = await opts.client.generate(
        model,
        {
          systemInstruction: opts.system,
          contents: [{ role: 'user', parts: opts.parts }],
          responseSchema: opts.schema,
          temperature: opts.temperature ?? 0.3,
          maxOutputTokens: opts.maxOutputTokens ?? 8192,
        },
        AbortSignal.any([
          AbortSignal.timeout(opts.timeoutMs ?? STRUCTURED_TIMEOUT_MS),
          ...(opts.signal ? [opts.signal] : []),
        ]),
      );
      if (res.promptFeedback?.blockReason) throw new ApiError('AI_BLOCKED');
      const cand = res.candidates?.[0];
      if (
        cand?.finishReason &&
        ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST'].includes(cand.finishReason)
      )
        throw new ApiError('AI_BLOCKED');
      const out = (cand?.content?.parts ?? [])
        .map((p) => ('text' in p && !p.thought ? p.text : ''))
        .join('');
      try {
        return { json: JSON.parse(out) as unknown, usage: res.usageMetadata, model };
      } catch {
        throw new ApiError(
          'AI_UNAVAILABLE',
          cand?.finishReason === 'MAX_TOKENS'
            ? 'Ответ модели оказался слишком длинным, попробуй уменьшить запрос'
            : 'Модель вернула некорректный ответ, попробуй ещё раз',
        );
      }
    } catch (err) {
      lastErr = err;
      const timedOut = err instanceof DOMException && err.name === 'TimeoutError';
      const overloaded = err instanceof GeminiError && [429, 500, 503].includes(err.status);
      if (!(timedOut || overloaded) || opts.signal?.aborted) throw err;
    }
  }
  if (lastErr instanceof DOMException)
    throw new ApiError('AI_UNAVAILABLE', 'ИИ не ответил вовремя, попробуй ещё раз');
  throw lastErr;
}
