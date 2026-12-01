import { contextBlock, FITNESS_COACH, PROMPT_VERSION, QUICK_PROMPTS } from '@volt/prompts';
import {
  AI_MEMORY_CATEGORIES,
  aiMealPlanRequestSchema,
  aiMemoryEntrySchema,
  aiProgramDraftSchema,
  aiProgramRequestSchema,
  fridgeListRequestSchema,
  progressReportRequestSchema,
  AI_PROPOSAL_TYPES,
} from '@volt/validation';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import {
  commitUsage,
  modelFor,
  releaseUsage,
  reserveUsage,
  usageToday,
  type AiFeature,
  type ModelTask,
} from '../ai/budget';
import {
  candidateExercises,
  generateMealPlan,
  generateProgram,
  listUserPrograms,
  saveProgram,
} from '../ai/plans';
import { historyContents, runCoachTurn, type ChatEvent, type StoredMessage } from '../ai/chat';
import { buildCoachContext, type CoachContext } from '../ai/context';
import {
  DEFAULT_MODELS,
  FALLBACK_CHAT_MODELS,
  GeminiClient,
  GeminiError,
  type UsageMetadata,
} from '../ai/gemini';
import type { ProposalRef } from '../ai/tools';
import { analyzeFridge } from '../ai/fridge';
import { analyzeProgress, buildProgressData } from '../ai/progress';
import { activePrompts, type PromptOverrides } from '../ai/prompt-store';
import { advanceJob, cancelJob, createVideoJob, listJobs } from '../ai/jobs';
import { MAX_VIDEO_BYTES, VIDEO_MIME } from '../ai/video';
import { MAX_VOICE_BYTES, parseVoiceCommand, VOICE_MIME } from '../ai/voice';
import { analyzeFoodImage, MAX_VISION_BYTES, VISION_MIME, type VisionMode } from '../ai/vision';
import type { AppEnv } from '../env';
import { ApiError } from '../errors';
import { requireAuth, requireRegistered } from '../middleware/auth';
import { byUser, rateLimit } from '../middleware/rate-limit';
import { parseJson, parseQuery } from '../validation/validate';

export const AI_CONSENT_TYPES = ['ai_processing', 'ai_memory', 'health_data_ai'] as const;
type AiConsent = (typeof AI_CONSENT_TYPES)[number];

/** Последнее решение пользователя по каждому согласию (журнал только дополняется). */
export async function aiConsents(
  db: D1Database,
  userId: string,
): Promise<Record<AiConsent, boolean>> {
  const { results } = await db
    .prepare(
      `SELECT c.consent_type, c.granted FROM user_consents c
       WHERE c.user_id = ? AND c.consent_type IN ('ai_processing', 'ai_memory', 'health_data_ai')
         AND c.created_at = (SELECT max(created_at) FROM user_consents
                             WHERE user_id = c.user_id AND consent_type = c.consent_type)`,
    )
    .bind(userId)
    .all<{ consent_type: AiConsent; granted: number }>();
  const out = { ai_processing: false, ai_memory: false, health_data_ai: false };
  for (const r of results) out[r.consent_type] = r.granted === 1;
  return out;
}

const idParam = z.string().uuid();
const titleSchema = z.string().trim().min(1).max(120);
const messageSchema = z.object({ text: z.string().trim().min(1).max(4000) });

interface ConversationRow {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

async function ownConversation(
  db: D1Database,
  userId: string,
  id: string,
): Promise<ConversationRow> {
  if (!idParam.safeParse(id).success) throw new ApiError('NOT_FOUND');
  const row = await db
    .prepare(
      'SELECT id, title, created_at, updated_at FROM ai_conversations WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
    )
    .bind(id, userId)
    .first<ConversationRow>();
  if (!row) throw new ApiError('NOT_FOUND');
  return row;
}

const titleFrom = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line;
};

/**
 * Генерирует ответ тренера на последнее сообщение пользователя и отдаёт его потоком SSE.
 * События: meta, delta, tool, proposal, done, error. Если клиент разорвал соединение,
 * генерация прерывается, а сообщение сохраняется со статусом stopped.
 */
async function streamReply(c: Context<AppEnv>, conversationId: string, userMessageId: string) {
  const db = c.env.DB;
  const userId = c.get('user').id;
  const now = new Date();
  const consents = await aiConsents(db, userId);
  if (!consents.ai_processing) throw new ApiError('AI_CONSENT_REQUIRED');
  const client = GeminiClient.fromEnv(c.env);
  const choice = await modelFor(db, 'chat', c.env.GEMINI_MODEL_CHAT, DEFAULT_MODELS.chat);
  const reservation = await reserveUsage(db, userId, 'chat', choice, now);

  const [{ results: history }, context] = await Promise.all([
    db
      .prepare(
        `SELECT role, content FROM ai_messages WHERE conversation_id = ? AND role IN ('user', 'assistant')
         ORDER BY created_at, rowid`,
      )
      .bind(conversationId)
      .all<StoredMessage>(),
    buildCoachContext(db, userId, now, consents.ai_memory, consents.health_data_ai),
  ]);

  const assistantId = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO ai_messages (id, conversation_id, user_id, role, content, model, status, created_at)
       VALUES (?, ?, ?, 'assistant', '', ?, 'streaming', ?)`,
    )
    .bind(
      assistantId,
      conversationId,
      userId,
      `${choice.model}#p${PROMPT_VERSION}`,
      new Date().toISOString(),
    )
    .run();

  return streamSSE(c, async (stream) => {
    const ctrl = new AbortController();
    stream.onAbort(() => ctrl.abort());
    const send = async (event: string, data: unknown) => {
      if (!ctrl.signal.aborted) await stream.writeSSE({ event, data: JSON.stringify(data) });
    };
    await send('meta', { conversationId, userMessageId, assistantMessageId: assistantId });

    let text = '';
    const proposals: ProposalRef[] = [];
    let status: 'complete' | 'stopped' | 'error' = 'complete';
    let usedModel = choice.model;
    try {
      const outcome = await runCoachTurn({
        client,
        models: [...new Set([choice.model, ...FALLBACK_CHAT_MODELS])],
        system: `${(await activePrompts(db)).FITNESS_COACH ?? FITNESS_COACH}\n\n${contextBlock(context)}`,
        contents: historyContents(history),
        toolCtx: {
          db,
          userId,
          today: context.today,
          now,
          conversationId,
          memoryEnabled: consents.ai_memory,
          healthDataEnabled: consents.health_data_ai,
        },
        signal: ctrl.signal,
        onEvent: async (e: ChatEvent) => {
          if (e.type === 'delta') {
            text += e.text;
            await send('delta', { text: e.text });
          } else if (e.type === 'tool') {
            await send('tool', { name: e.name });
          } else {
            proposals.push(e.proposal);
            await send('proposal', e.proposal);
          }
        },
      });
      if (!outcome.text.trim() && !proposals.length)
        throw new ApiError('AI_UNAVAILABLE', 'Модель вернула пустой ответ', {
          finishReason: outcome.finishReason,
        });
      if (outcome.finishReason === 'MAX_TOKENS') text += '\n\n_(Ответ обрезан по длине.)_';
      usedModel = outcome.model;
      await commitUsage(db, reservation, outcome.usage, choice, new Date());
      await send('done', {
        messageId: assistantId,
        finishReason: outcome.finishReason,
        ...(c.env.APP_ENV === 'development' ? { usage: outcome.usage } : {}),
      });
    } catch (err) {
      if (ctrl.signal.aborted) {
        status = 'stopped';
        await commitUsage(db, reservation, undefined, choice, new Date());
      } else {
        status = 'error';
        const apiErr =
          err instanceof ApiError
            ? err
            : err instanceof GeminiError && err.status === 429
              ? new ApiError('AI_UNAVAILABLE', 'ИИ перегружен, попробуй через минуту')
              : new ApiError('AI_UNAVAILABLE');
        if (err instanceof GeminiError) console.error('gemini', err.status, err.detail);
        else if (!(err instanceof ApiError)) console.error('chat', err);
        // Если модель ничего не успела вернуть, запрос не списывается с дневного лимита.
        if (!text) await releaseUsage(db, reservation, new Date());
        else await commitUsage(db, reservation, undefined, choice, new Date());
        await send('error', {
          code: apiErr.code,
          message: apiErr.message,
          retryable: apiErr.retryable,
          // В development-окружении — причина от Gemini для диагностики (ключ в ней не возвращается).
          ...(c.env.APP_ENV === 'development' && err instanceof GeminiError
            ? { debug: `${err.status} ${err.detail.slice(0, 300)}` }
            : c.env.APP_ENV === 'development'
              ? {
                  debug:
                    err instanceof ApiError
                      ? JSON.stringify(err.details ?? null)
                      : String(err).slice(0, 300),
                }
              : {}),
        });
      }
    } finally {
      const ts = new Date().toISOString();
      await db.batch([
        db
          .prepare(
            'UPDATE ai_messages SET content = ?, status = ?, attachments_json = ?, model = ? WHERE id = ?',
          )
          .bind(
            text,
            status,
            JSON.stringify({ proposals }),
            `${usedModel}#p${PROMPT_VERSION}`,
            assistantId,
          ),
        db
          .prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ?')
          .bind(ts, conversationId),
      ]);
    }
  });
}

/** Ошибка Gemini → понятная пользователю ошибка API (подробности — только в журнале). */
function toApiError(err: unknown, debug = false): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof GeminiError) {
    console.error('gemini', err.status, err.detail);
    const details = debug ? { debug: `${err.status} ${err.detail.slice(0, 300)}` } : undefined;
    return err.status === 429 || err.status === 503
      ? new ApiError('AI_UNAVAILABLE', 'ИИ перегружен, попробуй через минуту', details)
      : new ApiError('AI_UNAVAILABLE', undefined, details);
  }
  console.error('ai', err);
  return new ApiError(
    'AI_UNAVAILABLE',
    undefined,
    debug ? { debug: String(err).slice(0, 300) } : undefined,
  );
}

/**
 * Общий порядок для разовых ИИ-задач: согласие → модель → резерв лимита → вызов → фиксация
 * расхода. Ошибка до ответа модели лимит не тратит.
 */
async function runAiTask<T>(
  c: Context<AppEnv>,
  feature: AiFeature,
  task: ModelTask,
  fn: (a: {
    client: GeminiClient;
    models: string[];
    context: CoachContext;
    prompts: PromptOverrides;
  }) => Promise<T & { usage: UsageMetadata | undefined }>,
): Promise<T> {
  const db = c.env.DB;
  const userId = c.get('user').id;
  const now = new Date();
  const consents = await aiConsents(db, userId);
  if (!consents.ai_processing) throw new ApiError('AI_CONSENT_REQUIRED');
  const client = GeminiClient.fromEnv(c.env);
  const envModel =
    task === 'vision' || task === 'video' ? c.env.GEMINI_MODEL_VISION : c.env.GEMINI_MODEL_CHAT;
  const choice = await modelFor(db, task, envModel, DEFAULT_MODELS.chat);
  const context = await buildCoachContext(
    db,
    userId,
    now,
    consents.ai_memory,
    consents.health_data_ai,
  );
  const reservation = await reserveUsage(db, userId, feature, choice, now);
  try {
    const out = await fn({
      client,
      models: [...new Set([choice.model, ...FALLBACK_CHAT_MODELS])],
      context,
      prompts: await activePrompts(db),
    });
    await commitUsage(db, reservation, out.usage, choice, new Date());
    const { usage: _usage, ...rest } = out;
    return rest as T;
  } catch (err) {
    await releaseUsage(db, reservation, new Date());
    throw toApiError(err, c.env.APP_ENV === 'development');
  }
}

const programSaveSchema = z.object({ draft: aiProgramDraftSchema });

const decisionSchema = z.object({
  decision: z.enum(['accepted', 'rejected']),
  /** Идентификатор созданной на устройстве записи (запись питания, цель). */
  resultRef: z.string().max(64).optional(),
});

const memoryCreateSchema = aiMemoryEntrySchema;
const memoryPatchSchema = z.object({ content: z.string().trim().min(1).max(500) });

export const aiRoutes = new Hono<AppEnv>()
  .use('*', requireAuth)
  /** Доступность ИИ, согласия и остаток дневного лимита. */
  .get('/status', rateLimit('ai-status', 60, 3600, byUser), async (c) => {
    const user = c.get('user');
    const [consents, usage, { model }] = await Promise.all([
      aiConsents(c.env.DB, user.id),
      usageToday(c.env.DB, user.id, new Date()),
      modelFor(c.env.DB, 'chat', c.env.GEMINI_MODEL_CHAT, DEFAULT_MODELS.chat).catch(() => ({
        model: '',
      })),
    ]);
    let available = false;
    let reason: string | null = null;
    if (!c.env.GEMINI_API_KEY) reason = 'not_configured';
    else if (user.isGuest) reason = 'guest';
    else {
      available = await GeminiClient.fromEnv(c.env)
        .ping(model)
        .catch(() => false);
      if (!available) reason = 'upstream_rejected';
    }
    return c.json({ available, reason, model, consents, usage, quickPrompts: QUICK_PROMPTS });
  })
  .use('*', requireRegistered)
  .post('/consents', rateLimit('ai-consent', 30, 3600, byUser), async (c) => {
    const body = await parseJson(
      c,
      z.object({
        type: z.enum(AI_CONSENT_TYPES),
        granted: z.boolean(),
        documentVersion: z.string().max(20).optional(),
      }),
    );
    const userId = c.get('user').id;
    await c.env.DB.prepare(
      `INSERT INTO user_consents (id, user_id, consent_type, granted, document_version, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        crypto.randomUUID(),
        userId,
        body.type,
        body.granted ? 1 : 0,
        body.documentVersion ?? null,
        new Date().toISOString(),
      )
      .run();
    return c.json({ consents: await aiConsents(c.env.DB, userId) });
  })

  // ── Диалоги ────────────────────────────────────────────────────────────────
  .get('/conversations', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT id, title, created_at, updated_at FROM ai_conversations
       WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 100`,
    )
      .bind(c.get('user').id)
      .all<ConversationRow>();
    return c.json({ items: results });
  })
  .post('/conversations', rateLimit('ai-conv', 60, 3600, byUser), async (c) => {
    const body = await parseJson(c, z.object({ title: titleSchema.optional() }));
    const id = crypto.randomUUID();
    const ts = new Date().toISOString();
    await c.env.DB.prepare(
      'INSERT INTO ai_conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    )
      .bind(id, c.get('user').id, body.title ?? '', ts, ts)
      .run();
    return c.json({ id, title: body.title ?? '', created_at: ts, updated_at: ts }, 201);
  })
  .patch('/conversations/:id', async (c) => {
    const userId = c.get('user').id;
    await ownConversation(c.env.DB, userId, c.req.param('id'));
    const body = await parseJson(c, z.object({ title: titleSchema }));
    await c.env.DB.prepare('UPDATE ai_conversations SET title = ? WHERE id = ? AND user_id = ?')
      .bind(body.title, c.req.param('id'), userId)
      .run();
    return c.json({ ok: true });
  })
  /** Удаление диалога — полное: сообщения удаляются каскадом. */
  .delete('/conversations/:id', async (c) => {
    const userId = c.get('user').id;
    await ownConversation(c.env.DB, userId, c.req.param('id'));
    await c.env.DB.prepare('DELETE FROM ai_conversations WHERE id = ? AND user_id = ?')
      .bind(c.req.param('id'), userId)
      .run();
    return c.body(null, 204);
  })
  .delete('/conversations', async (c) => {
    await c.env.DB.prepare('DELETE FROM ai_conversations WHERE user_id = ?')
      .bind(c.get('user').id)
      .run();
    return c.body(null, 204);
  })
  .get('/conversations/:id/messages', async (c) => {
    const userId = c.get('user').id;
    const conv = await ownConversation(c.env.DB, userId, c.req.param('id'));
    const { results } = await c.env.DB.prepare(
      `SELECT m.id, m.role, m.content, m.status, m.created_at, m.attachments_json
       FROM ai_messages m WHERE m.conversation_id = ? AND m.role IN ('user', 'assistant')
       ORDER BY m.created_at, m.rowid LIMIT 500`,
    )
      .bind(conv.id)
      .all<{
        id: string;
        role: string;
        content: string;
        status: string;
        created_at: string;
        attachments_json: string;
      }>();
    const proposalIds = new Set<string>();
    const items = results.map((m) => {
      let proposals: ProposalRef[] = [];
      try {
        const parsed = JSON.parse(m.attachments_json) as { proposals?: ProposalRef[] };
        proposals = Array.isArray(parsed.proposals) ? parsed.proposals : [];
      } catch {
        proposals = [];
      }
      for (const p of proposals) proposalIds.add(p.id);
      return {
        id: m.id,
        role: m.role,
        content: m.content,
        // «streaming» дольше 10 минут значит, что генерация оборвалась вместе с соединением.
        status:
          m.status === 'streaming' && Date.now() - Date.parse(m.created_at) > 600_000
            ? 'stopped'
            : m.status,
        created_at: m.created_at,
        proposals,
      };
    });
    const statuses = new Map<string, string>();
    if (proposalIds.size) {
      const ids = [...proposalIds];
      const { results: rows } = await c.env.DB.prepare(
        `SELECT id, status, expires_at FROM ai_proposed_actions WHERE user_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
      )
        .bind(userId, ...ids)
        .all<{ id: string; status: string; expires_at: string }>();
      for (const r of rows)
        statuses.set(
          r.id,
          r.status === 'pending' && r.expires_at < new Date().toISOString() ? 'expired' : r.status,
        );
    }
    return c.json({
      conversation: conv,
      items: items.map((m) => ({
        ...m,
        proposals: m.proposals.map((p) => ({ ...p, status: statuses.get(p.id) ?? 'expired' })),
      })),
    });
  })
  .post('/conversations/:id/messages', rateLimit('ai-chat', 20, 60, byUser), async (c) => {
    const userId = c.get('user').id;
    const conv = await ownConversation(c.env.DB, userId, c.req.param('id'));
    const body = await parseJson(c, messageSchema);
    const id = crypto.randomUUID();
    const ts = new Date().toISOString();
    // Проверки согласия и лимита — до сохранения сообщения, чтобы отказ не оставлял «висящий» вопрос.
    if (!(await aiConsents(c.env.DB, userId)).ai_processing)
      throw new ApiError('AI_CONSENT_REQUIRED');
    if (!c.env.GEMINI_API_KEY) throw new ApiError('AI_UNAVAILABLE');
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO ai_messages (id, conversation_id, user_id, role, content, status, created_at)
         VALUES (?, ?, ?, 'user', ?, 'complete', ?)`,
      ).bind(id, conv.id, userId, body.text, ts),
      c.env.DB.prepare('UPDATE ai_conversations SET title = ?, updated_at = ? WHERE id = ?').bind(
        conv.title || titleFrom(body.text),
        ts,
        conv.id,
      ),
    ]);
    try {
      return await streamReply(c, conv.id, id);
    } catch (err) {
      // Лимит или недоступность до начала генерации: сообщение пользователя убираем.
      await c.env.DB.prepare('DELETE FROM ai_messages WHERE id = ?').bind(id).run();
      throw err;
    }
  })
  /** Повторная генерация: удаляет последний ответ и отвечает заново на последнее сообщение пользователя. */
  .post('/conversations/:id/regenerate', rateLimit('ai-chat', 20, 60, byUser), async (c) => {
    const userId = c.get('user').id;
    const conv = await ownConversation(c.env.DB, userId, c.req.param('id'));
    const lastUser = await c.env.DB.prepare(
      `SELECT id, created_at FROM ai_messages WHERE conversation_id = ? AND role = 'user'
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
      .bind(conv.id)
      .first<{ id: string; created_at: string }>();
    if (!lastUser) throw new ApiError('VALIDATION_ERROR', 'В диалоге нет сообщений');
    if (!(await aiConsents(c.env.DB, userId)).ai_processing)
      throw new ApiError('AI_CONSENT_REQUIRED');
    await c.env.DB.prepare(
      `DELETE FROM ai_messages WHERE conversation_id = ? AND role = 'assistant'
       AND rowid > (SELECT rowid FROM ai_messages WHERE id = ?)`,
    )
      .bind(conv.id, lastUser.id)
      .run();
    return streamReply(c, conv.id, lastUser.id);
  })

  // ── Фото еды и этикеток ───────────────────────────────────────────────────
  /**
   * Распознавание фото (тело — само изображение). Фото не сохраняется: только передаётся модели.
   * Результат — оценка для редактирования в приложении, в дневник он сам не записывается.
   */
  .post('/vision/food', rateLimit('ai-vision', 10, 60, byUser), async (c) => {
    const q = parseQuery(
      c,
      z.object({ mode: z.enum(['plate', 'label']), note: z.string().trim().max(300).optional() }),
    );
    const mime = (c.req.header('Content-Type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!VISION_MIME.has(mime))
      throw new ApiError('VALIDATION_ERROR', 'Нужно фото JPEG, PNG или WebP');
    if (Number(c.req.header('Content-Length') ?? '0') > MAX_VISION_BYTES)
      throw new ApiError('PAYLOAD_TOO_LARGE');
    const image = new Uint8Array(await c.req.arrayBuffer());
    if (image.byteLength > MAX_VISION_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE');
    if (image.byteLength < 100) throw new ApiError('VALIDATION_ERROR', 'Пустое изображение');

    const db = c.env.DB;
    const userId = c.get('user').id;
    if (!(await aiConsents(db, userId)).ai_processing) throw new ApiError('AI_CONSENT_REQUIRED');
    const client = GeminiClient.fromEnv(c.env);
    const choice = await modelFor(db, 'vision', c.env.GEMINI_MODEL_VISION, DEFAULT_MODELS.vision);
    const mode = q.mode as VisionMode;
    const reservation = await reserveUsage(
      db,
      userId,
      mode === 'label' ? 'label_photo' : 'food_photo',
      choice,
      new Date(),
    );
    try {
      const out = await analyzeFoodImage({
        prompts: await activePrompts(db),
        client,
        models: [...new Set([choice.model, ...FALLBACK_CHAT_MODELS])],
        image,
        mimeType: mime,
        mode,
        note: q.note ?? null,
      });
      await commitUsage(db, reservation, out.usage, choice, new Date());
      return c.json(out.result);
    } catch (err) {
      await releaseUsage(db, reservation, new Date());
      throw toApiError(err, c.env.APP_ENV === 'development');
    }
  })

  /**
   * Голосовая команда: тело — короткая запись (AAC и др., до 1 МБ), заголовок X-Voice-Screen —
   * состояние экрана в JSON (URL-кодированное). Ответ — разобранная команда; запись данных
   * выполняет приложение только после подтверждения пользователем. Аудио не сохраняется.
   */
  .post('/voice', rateLimit('ai-voice', 20, 60, byUser), async (c) => {
    const mime = (c.req.header('Content-Type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!VOICE_MIME.has(mime))
      throw new ApiError('VALIDATION_ERROR', 'Неподдерживаемый формат записи');
    if (Number(c.req.header('Content-Length') ?? '0') > MAX_VOICE_BYTES)
      throw new ApiError('PAYLOAD_TOO_LARGE');
    const audio = new Uint8Array(await c.req.arrayBuffer());
    if (audio.byteLength > MAX_VOICE_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE');
    if (audio.byteLength < 200) throw new ApiError('VALIDATION_ERROR', 'Запись слишком короткая');
    const rawScreen = c.req.header('X-Voice-Screen') ?? '';
    if (rawScreen.length > 4000)
      throw new ApiError('VALIDATION_ERROR', 'Слишком большой контекст экрана');
    let screen: unknown = null;
    try {
      screen = rawScreen ? (JSON.parse(decodeURIComponent(rawScreen)) as unknown) : null;
    } catch {
      throw new ApiError('VALIDATION_ERROR', 'Некорректный контекст экрана');
    }
    const result = await runAiTask(c, 'voice_parse', 'structured', (a) =>
      parseVoiceCommand({
        client: a.client,
        models: a.models,
        prompts: a.prompts,
        audio,
        mimeType: mime,
        screen,
      }),
    );
    return c.json(result.command);
  })

  // ── Анализ техники по видео (асинхронная задача) ─────────────────────────────
  /**
   * Тело — видео (MP4/MOV/WebM/3GP, до 30 МБ). Видео сразу передаётся во временное хранилище
   * Gemini и у нас не сохраняется. Ответ 202 — задача; её статус и результат — GET /ai/jobs/:id.
   */
  .post('/video/analyze', rateLimit('ai-video', 5, 3600, byUser), async (c) => {
    const q = parseQuery(
      c,
      z.object({
        exerciseId: z.string().max(64).optional(),
        note: z.string().trim().max(300).optional(),
      }),
    );
    const mime = (c.req.header('Content-Type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!VIDEO_MIME.has(mime))
      throw new ApiError('VALIDATION_ERROR', 'Нужно видео MP4, MOV, WebM или 3GP');
    if (Number(c.req.header('Content-Length') ?? '0') > MAX_VIDEO_BYTES)
      throw new ApiError('PAYLOAD_TOO_LARGE');
    const db = c.env.DB;
    const userId = c.get('user').id;
    if (!(await aiConsents(db, userId)).ai_processing) throw new ApiError('AI_CONSENT_REQUIRED');
    const exercise = q.exerciseId
      ? await db
          .prepare('SELECT id, name_ru FROM exercises WHERE id = ?')
          .bind(q.exerciseId)
          .first<{ id: string; name_ru: string }>()
      : null;
    if (q.exerciseId && !exercise) throw new ApiError('VALIDATION_ERROR', 'Упражнение не найдено');
    const video = new Uint8Array(await c.req.arrayBuffer());
    if (video.byteLength > MAX_VIDEO_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE');
    if (video.byteLength < 1000) throw new ApiError('VALIDATION_ERROR', 'Пустое видео');
    const choice = await modelFor(db, 'video', c.env.GEMINI_MODEL_VISION, DEFAULT_MODELS.vision);
    try {
      const job = await createVideoJob({
        db,
        client: GeminiClient.fromEnv(c.env),
        userId,
        choice,
        video,
        params: {
          exerciseId: exercise?.id ?? null,
          exerciseName: exercise?.name_ru ?? null,
          note: q.note ?? null,
          mimeType: mime,
        },
        now: new Date(),
      });
      return c.json(job, 202);
    } catch (err) {
      throw toApiError(err, c.env.APP_ENV === 'development');
    }
  })
  .get('/jobs', async (c) => c.json({ items: await listJobs(c.env.DB, c.get('user').id) }))
  /** Статус задачи. Запрос статуса продвигает задачу: когда видео готово, здесь идёт анализ. */
  .get('/jobs/:id', rateLimit('ai-job-poll', 120, 600, byUser), async (c) => {
    const db = c.env.DB;
    const userId = c.get('user').id;
    try {
      const job = await advanceJob({
        prompts: await activePrompts(db),
        db,
        client: GeminiClient.fromEnv(c.env),
        userId,
        id: c.req.param('id'),
        choice: await modelFor(db, 'video', c.env.GEMINI_MODEL_VISION, DEFAULT_MODELS.vision),
        fallbackModels: FALLBACK_CHAT_MODELS,
        injuries: async () => {
          const p = await db
            .prepare('SELECT injuries_json FROM profiles WHERE user_id = ?')
            .bind(userId)
            .first<{ injuries_json: string }>();
          try {
            const v = JSON.parse(p?.injuries_json ?? '[]') as unknown;
            return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
          } catch {
            return [];
          }
        },
        now: () => new Date(),
      });
      return c.json(job);
    } catch (err) {
      throw toApiError(err, c.env.APP_ENV === 'development');
    }
  })
  .delete('/jobs/:id', async (c) =>
    c.json(
      await cancelJob(
        c.env.DB,
        GeminiClient.fromEnv(c.env),
        c.get('user').id,
        c.req.param('id'),
        new Date(),
      ),
    ),
  )

  // ── Умный холодильник ───────────────────────────────────────────────────────
  /** Фото холодильника (тело — изображение): продукты с уверенностью и рецепты. Фото не хранится. */
  .post('/fridge/photo', rateLimit('ai-fridge', 10, 3600, byUser), async (c) => {
    const q = parseQuery(c, z.object({ wishes: z.string().trim().max(300).optional() }));
    const mime = (c.req.header('Content-Type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!VISION_MIME.has(mime))
      throw new ApiError('VALIDATION_ERROR', 'Нужно фото JPEG, PNG или WebP');
    if (Number(c.req.header('Content-Length') ?? '0') > MAX_VISION_BYTES)
      throw new ApiError('PAYLOAD_TOO_LARGE');
    const image = new Uint8Array(await c.req.arrayBuffer());
    if (image.byteLength > MAX_VISION_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE');
    if (image.byteLength < 100) throw new ApiError('VALIDATION_ERROR', 'Пустое изображение');
    const result = await runAiTask(c, 'fridge', 'vision', (a) =>
      analyzeFridge({
        ...a,
        image: { bytes: image, mimeType: mime },
        products: null,
        wishes: q.wishes ?? null,
      }),
    );
    return c.json(result);
  })
  /** Подтверждённый пользователем список продуктов → рецепты только из него. */
  .post('/fridge/list', rateLimit('ai-fridge', 10, 3600, byUser), async (c) => {
    const body = await parseJson(c, fridgeListRequestSchema);
    const result = await runAiTask(c, 'fridge', 'structured', (a) =>
      analyzeFridge({ ...a, image: null, products: body.products, wishes: body.wishes ?? null }),
    );
    return c.json(result);
  })

  // ── Анализ прогресса ────────────────────────────────────────────────────────
  /** Отчёт за 7/30/90 дней: агрегаты считает сервер, модель описывает тенденции. */
  .post('/progress/report', rateLimit('ai-progress', 10, 3600, byUser), async (c) => {
    const { periodDays } = await parseJson(c, progressReportRequestSchema);
    const userId = c.get('user').id;
    const result = await runAiTask(c, 'progress_report', 'structured', async (a) => {
      const consents = await aiConsents(c.env.DB, userId);
      const data = await buildProgressData(
        c.env.DB,
        userId,
        a.context.today,
        periodDays,
        a.context,
        consents.health_data_ai,
      );
      return analyzeProgress({ ...a, data });
    });
    return c.json(result);
  })

  // ── Генераторы программ и меню ─────────────────────────────────────────────
  /** Черновик программы: упражнения только из каталога и доступного оборудования. Не сохраняется. */
  .post('/plans/workout', rateLimit('ai-plan', 10, 3600, byUser), async (c) => {
    const body = await parseJson(c, aiProgramRequestSchema);
    const result = await runAiTask(c, 'workout_plan', 'structured', async (a) => {
      const p = await c.env.DB.prepare(
        'SELECT training_location, equipment_json FROM profiles WHERE user_id = ?',
      )
        .bind(c.get('user').id)
        .first<{ training_location: string | null; equipment_json: string }>();
      const labels = (() => {
        try {
          const v = JSON.parse(p?.equipment_json ?? '[]') as unknown;
          return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
        } catch {
          return [];
        }
      })();
      const candidates = await candidateExercises(c.env.DB, p?.training_location ?? null, labels);
      const out = await generateProgram({ ...a, candidates, request: body });
      const names = new Map(candidates.map((x) => [x.id, x.name]));
      return {
        draft: out.draft,
        dropped: out.dropped,
        exerciseNames: Object.fromEntries(
          out.draft.days.flatMap((d) =>
            d.exercises.map((e) => [e.exerciseId, names.get(e.exerciseId) ?? e.exerciseId]),
          ),
        ),
        usage: out.usage,
      };
    });
    return c.json(result);
  })
  /** Сохранение программы (после просмотра и правки пользователем). */
  .post('/programs', rateLimit('ai-program-save', 30, 3600, byUser), async (c) => {
    const { draft } = await parseJson(c, programSaveSchema);
    const userId = c.get('user').id;
    const p = await c.env.DB.prepare('SELECT training_location FROM profiles WHERE user_id = ?')
      .bind(userId)
      .first<{ training_location: string | null }>();
    const id = await saveProgram(c.env.DB, userId, draft, p?.training_location ?? null, new Date());
    const program = (await listUserPrograms(c.env.DB, userId)).find((x) => x.id === id);
    return c.json(program, 201);
  })
  .get('/programs', async (c) =>
    c.json({ items: await listUserPrograms(c.env.DB, c.get('user').id) }),
  )
  .delete('/programs/:id', async (c) => {
    const res = await c.env.DB.prepare(
      'UPDATE workout_programs SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL',
    )
      .bind(new Date().toISOString(), new Date().toISOString(), c.req.param('id'), c.get('user').id)
      .run();
    if (!res.meta.changes) throw new ApiError('NOT_FOUND');
    return c.body(null, 204);
  })
  /** Меню на 1–7 дней. Суммы, отклонение от нормы и список покупок считает сервер. */
  .post('/plans/meal', rateLimit('ai-plan', 10, 3600, byUser), async (c) => {
    const body = await parseJson(c, aiMealPlanRequestSchema);
    const result = await runAiTask(c, 'meal_plan', 'structured', async (a) => {
      if (!a.context.target_macros)
        throw new ApiError('VALIDATION_ERROR', 'Сначала задай дневную норму КБЖУ в профиле');
      return generateMealPlan({ ...a, request: body });
    });
    return c.json(result);
  })

  // ── Предложения ИИ ─────────────────────────────────────────────────────────
  .get('/proposals', async (c) => {
    const q = parseQuery(
      c,
      z.object({ status: z.enum(['pending', 'accepted', 'rejected', 'expired']).optional() }),
    );
    const now = new Date().toISOString();
    const { results } = await c.env.DB.prepare(
      `SELECT id, conversation_id, action_type AS type, payload_json, status, created_at, decided_at, expires_at
       FROM ai_proposed_actions WHERE user_id = ? AND action_type IN (${AI_PROPOSAL_TYPES.map(() => '?').join(',')})
         AND (? IS NULL OR status = ?) ORDER BY created_at DESC LIMIT 100`,
    )
      .bind(c.get('user').id, ...AI_PROPOSAL_TYPES, q.status ?? null, q.status ?? null)
      .all<
        {
          id: string;
          type: string;
          payload_json: string;
          status: string;
          expires_at: string;
        } & Record<string, unknown>
      >();
    return c.json({
      items: results
        .map(({ payload_json, ...r }) => ({
          ...r,
          status: r.status === 'pending' && r.expires_at < now ? 'expired' : r.status,
          payload: JSON.parse(payload_json) as unknown,
        }))
        .filter((r) => !q.status || r.status === q.status),
    });
  })
  /**
   * Решение пользователя. memory_entry применяется на сервере; запись питания и цель
   * создаются в приложении (локальная база + синхронизация), сюда приходит только итог.
   */
  .post('/proposals/:id/decision', async (c) => {
    const userId = c.get('user').id;
    const id = c.req.param('id');
    if (!idParam.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const body = await parseJson(c, decisionSchema);
    const db = c.env.DB;
    const p = await db
      .prepare(
        'SELECT id, action_type, payload_json, status, expires_at FROM ai_proposed_actions WHERE id = ? AND user_id = ?',
      )
      .bind(id, userId)
      .first<{
        id: string;
        action_type: string;
        payload_json: string;
        status: string;
        expires_at: string;
      }>();
    if (!p) throw new ApiError('NOT_FOUND');
    const now = new Date().toISOString();
    if (p.status !== 'pending') {
      if (p.status === body.decision) return c.json({ id, status: p.status, resultRef: null });
      throw new ApiError('CONFLICT', 'Решение по этому предложению уже принято');
    }
    if (p.expires_at < now) {
      await db
        .prepare(`UPDATE ai_proposed_actions SET status = 'expired' WHERE id = ?`)
        .bind(id)
        .run();
      throw new ApiError('CONFLICT', 'Срок действия предложения истёк');
    }
    let resultRef = body.resultRef ?? null;
    const stmts: D1PreparedStatement[] = [];
    if (body.decision === 'accepted' && p.action_type === 'memory_entry') {
      if (!(await aiConsents(db, userId)).ai_memory)
        throw new ApiError('AI_CONSENT_REQUIRED', 'Включи память ИИ в настройках');
      const entry = aiMemoryEntrySchema.parse(JSON.parse(p.payload_json));
      resultRef = crypto.randomUUID();
      stmts.push(
        db
          .prepare(
            `INSERT INTO ai_memory (id, user_id, category, content, confirmed_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(resultRef, userId, entry.category, entry.content, now, now, now),
      );
    }
    stmts.push(
      db
        .prepare(
          `UPDATE ai_proposed_actions SET status = ?, decided_at = ?, result_ref = ? WHERE id = ? AND status = 'pending'`,
        )
        .bind(body.decision, now, resultRef, id),
    );
    await db.batch(stmts);
    return c.json({ id, status: body.decision, resultRef });
  })

  // ── Персональная память ───────────────────────────────────────────────────
  .get('/memory', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT id, category, content, created_at, updated_at FROM ai_memory
       WHERE user_id = ? AND deleted_at IS NULL ORDER BY category, updated_at DESC LIMIT 200`,
    )
      .bind(c.get('user').id)
      .all();
    return c.json({ items: results, categories: AI_MEMORY_CATEGORIES });
  })
  .post('/memory', rateLimit('ai-memory', 60, 3600, byUser), async (c) => {
    const body = await parseJson(c, memoryCreateSchema);
    const userId = c.get('user').id;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      `INSERT INTO ai_memory (id, user_id, category, content, confirmed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, userId, body.category, body.content, now, now, now)
      .run();
    return c.json(
      { id, category: body.category, content: body.content, created_at: now, updated_at: now },
      201,
    );
  })
  .patch('/memory/:id', async (c) => {
    const body = await parseJson(c, memoryPatchSchema);
    const res = await c.env.DB.prepare(
      `UPDATE ai_memory SET content = ?, version = version + 1, updated_at = ?
       WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    )
      .bind(body.content, new Date().toISOString(), c.req.param('id'), c.get('user').id)
      .run();
    if (!res.meta.changes) throw new ApiError('NOT_FOUND');
    return c.json({ ok: true });
  })
  /** Удаление из памяти — физическое: удалённый факт больше нигде не хранится. */
  .delete('/memory/:id', async (c) => {
    const res = await c.env.DB.prepare('DELETE FROM ai_memory WHERE id = ? AND user_id = ?')
      .bind(c.req.param('id'), c.get('user').id)
      .run();
    if (!res.meta.changes) throw new ApiError('NOT_FOUND');
    return c.body(null, 204);
  })
  .delete('/memory', async (c) => {
    await c.env.DB.prepare('DELETE FROM ai_memory WHERE user_id = ?').bind(c.get('user').id).run();
    return c.body(null, 204);
  });
