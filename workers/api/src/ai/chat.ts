import { ApiError } from '../errors';
import { addUsage } from './budget';
import {
  GeminiError,
  type FunctionDeclaration,
  type GeminiClient,
  type GeminiContent,
  type GeminiPart,
  type UsageMetadata,
} from './gemini';
import { PROPOSAL_TOOLS, READ_TOOLS, runTool, type ProposalRef, type ToolContext } from './tools';

/** Событие чата для клиента (передаётся как SSE). */
export type ChatEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool'; name: string }
  | { type: 'proposal'; proposal: ProposalRef };

export interface ChatOutcome {
  text: string;
  proposals: ProposalRef[];
  usage: UsageMetadata | undefined;
  finishReason: string | null;
  /** Модель, которая фактически ответила (после возможного перехода на запасную). */
  model: string;
}

/** Не больше 4 раундов вызова инструментов; последний раунд идёт без инструментов — только ответ. */
export const MAX_TOOL_ROUNDS = 4;
const BLOCKED_REASONS = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII']);

export function coachTools(memoryEnabled: boolean): FunctionDeclaration[] {
  return [
    ...READ_TOOLS,
    ...PROPOSAL_TOOLS.filter((t) => memoryEnabled || t.name !== 'propose_memory_entry'),
  ];
}

export interface StoredMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * История для модели: последние сообщения в пределах бюджета символов, начиная с сообщения
 * пользователя (Gemini требует чередование, первым идёт user). Пустые ответы пропускаются.
 */
export function historyContents(
  messages: StoredMessage[],
  maxChars = 24_000,
  maxMessages = 20,
): GeminiContent[] {
  const picked: GeminiContent[] = [];
  let total = 0;
  for (let i = messages.length - 1; i >= 0 && picked.length < maxMessages; i--) {
    const m = messages[i]!;
    const text = m.content.trim();
    if (!text) continue;
    if (total + text.length > maxChars && picked.length > 0) break;
    total += text.length;
    const role = m.role === 'user' ? 'user' : 'model';
    const head = picked[0];
    if (head && head.role === role) {
      // Два сообщения одной роли подряд (например, ответ был остановлен пустым) — склеиваем.
      head.parts.unshift({ text: `${text}\n\n` });
    } else {
      picked.unshift({ role, parts: [{ text }] });
    }
  }
  while (picked.length && picked[0]!.role !== 'user') picked.shift();
  return picked;
}

/**
 * Диалог с инструментами: потоковая генерация, вызовы инструментов на сервере, возврат
 * результатов модели. Текст отдаётся по мере поступления через onEvent.
 */
export async function runCoachTurn(opts: {
  client: GeminiClient;
  /** Основная модель и запасные: на запасную переходим, если основная перегружена до начала ответа. */
  models: string[];
  system: string;
  contents: GeminiContent[];
  toolCtx: ToolContext;
  signal?: AbortSignal;
  onEvent: (e: ChatEvent) => Promise<void> | void;
}): Promise<ChatOutcome> {
  const contents = [...opts.contents];
  const tools = coachTools(opts.toolCtx.memoryEnabled);
  const outcome: ChatOutcome = {
    text: '',
    proposals: [],
    usage: undefined,
    finishReason: null,
    model: opts.models[0]!,
  };
  let modelIdx = 0;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const lastRound = round === MAX_TOOL_ROUNDS - 1;
    const modelParts: GeminiPart[] = [];
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    let roundUsage: UsageMetadata | undefined;

    try {
      for await (const chunk of opts.client.stream(
        opts.models[modelIdx]!,
        {
          systemInstruction: opts.system,
          contents,
          tools: lastRound ? undefined : tools,
          temperature: 0.6,
          maxOutputTokens: 4096,
        },
        opts.signal,
      )) {
        if (chunk.promptFeedback?.blockReason) throw new ApiError('AI_BLOCKED');
        if (chunk.usageMetadata) roundUsage = chunk.usageMetadata;
        const cand = chunk.candidates?.[0];
        if (cand?.finishReason) {
          outcome.finishReason = cand.finishReason;
          if (BLOCKED_REASONS.has(cand.finishReason) && !outcome.text)
            throw new ApiError('AI_BLOCKED');
        }
        for (const part of cand?.content?.parts ?? []) {
          modelParts.push(part);
          if ('functionCall' in part) {
            calls.push({ name: part.functionCall.name, args: part.functionCall.args ?? {} });
          } else if ('text' in part && !part.thought && part.text) {
            outcome.text += part.text;
            await opts.onEvent({ type: 'delta', text: part.text });
          }
        }
      }
    } catch (err) {
      const overloaded = err instanceof GeminiError && [429, 500, 503].includes(err.status);
      if (overloaded && !modelParts.length && modelIdx < opts.models.length - 1) {
        modelIdx++;
        outcome.model = opts.models[modelIdx]!;
        round--;
        continue;
      }
      throw err;
    }
    // В потоке usageMetadata накопительный: берём последний фрагмент каждого раунда.
    outcome.usage = addUsage(outcome.usage, roundUsage);
    if (!calls.length) break;

    contents.push({ role: 'model', parts: modelParts });
    const responses: GeminiPart[] = [];
    for (const call of calls) {
      await opts.onEvent({ type: 'tool', name: call.name });
      const allowed = tools.some((t) => t.name === call.name);
      const result = allowed
        ? await runTool(call.name, call.args, opts.toolCtx).catch(() => ({
            response: { error: 'tool_failed' } as Record<string, unknown>,
            proposal: undefined,
          }))
        : { response: { error: 'unknown_tool' } as Record<string, unknown>, proposal: undefined };
      if (result.proposal) {
        outcome.proposals.push(result.proposal);
        await opts.onEvent({ type: 'proposal', proposal: result.proposal });
      }
      responses.push({ functionResponse: { name: call.name, response: result.response } });
    }
    contents.push({ role: 'user', parts: responses });
  }
  return outcome;
}
