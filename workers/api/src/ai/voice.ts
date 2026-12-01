import type { PromptOverrides } from './prompt-store';
import { VOICE_COMMAND_PARSER } from '@volt/prompts';
import { voiceCommandSchema, VOICE_COMMANDS, type VoiceCommand } from '@volt/validation';
import { ApiError } from '../errors';
import type { GeminiClient, UsageMetadata } from './gemini';
import { generateStructured } from './structured';
import { toBase64 } from './vision';

const num = { type: 'NUMBER', nullable: true };
const int = { type: 'INTEGER', nullable: true };
const str = { type: 'STRING', nullable: true };

export const VOICE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    command: { type: 'STRING', enum: [...VOICE_COMMANDS] },
    transcript: { type: 'STRING' },
    exercise: str,
    weightKg: num,
    reps: int,
    restSec: int,
    waterMl: int,
    food: str,
    amountG: num,
    needsClarification: { type: 'BOOLEAN' },
    clarificationQuestion: str,
    needsConfirmation: { type: 'BOOLEAN' },
  },
  required: [
    'command',
    'transcript',
    'exercise',
    'weightKg',
    'reps',
    'restSec',
    'waterMl',
    'food',
    'amountG',
    'needsClarification',
    'clarificationQuestion',
    'needsConfirmation',
  ],
};

export const VOICE_MIME = new Set([
  'audio/aac',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/3gpp',
]);
export const MAX_VOICE_BYTES = 1024 * 1024;

const WRITE_COMMANDS = new Set<VoiceCommand['command']>(['log_set', 'log_water', 'log_food']);

/**
 * Проверка команды: схема Zod и бизнес-правила. Любая запись данных — только с подтверждением;
 * команда записи без нужных параметров превращается в уточняющий вопрос.
 */
export function normalizeVoice(raw: unknown): VoiceCommand {
  const parsed = voiceCommandSchema.safeParse(raw);
  if (!parsed.success)
    throw new ApiError('AI_UNAVAILABLE', 'Не удалось разобрать команду, попробуй ещё раз');
  const c = parsed.data;
  const missing =
    (c.command === 'log_set' && c.reps === null) ||
    (c.command === 'log_water' && c.waterMl === null) ||
    (c.command === 'log_food' && c.food === null);
  // start_rest без времени — не ошибка: приложение возьмёт отдых из плана упражнения.
  return {
    ...c,
    needsConfirmation: WRITE_COMMANDS.has(c.command) ? true : c.needsConfirmation,
    needsClarification: c.needsClarification || missing || c.command === 'unknown',
    clarificationQuestion:
      c.clarificationQuestion ??
      (missing
        ? 'Не расслышал все параметры. Повтори, пожалуйста, полностью.'
        : c.command === 'unknown'
          ? 'Не понял команду. Повтори иначе?'
          : null),
  };
}

export async function parseVoiceCommand(opts: {
  client: GeminiClient;
  models: string[];
  prompts?: PromptOverrides;
  audio: Uint8Array;
  mimeType: string;
  screen: unknown;
}): Promise<{ command: VoiceCommand; usage: UsageMetadata | undefined }> {
  const out = await generateStructured({
    client: opts.client,
    models: opts.models,
    system: opts.prompts?.VOICE_COMMAND_PARSER ?? VOICE_COMMAND_PARSER,
    parts: [
      { inlineData: { mimeType: opts.mimeType, data: toBase64(opts.audio) } },
      {
        text: `Состояние экрана (данные): ${JSON.stringify(opts.screen ?? null).replace(/</g, '\\u003c')}`,
      },
    ],
    schema: VOICE_RESPONSE_SCHEMA,
    temperature: 0.1,
    maxOutputTokens: 1024,
    timeoutMs: 30_000,
  });
  return { command: normalizeVoice(out.json), usage: out.usage };
}
