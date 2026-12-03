import type { AiPlannedEventProposal, FoodEntryData, GoalData } from '@volt/validation';
import { addEvent, deleteEvent, getEvent, updateEvent } from '../engagement/planner';
import { ApiRequestError, NetworkError, type ApiClient } from '../api/client';
import type { ActionContext } from '../data/actions';
import { SseParser } from './sse';

export type AiConsentType = 'ai_processing' | 'ai_memory' | 'health_data_ai';

export interface AiStatus {
  available: boolean;
  reason: 'not_configured' | 'guest' | 'upstream_rejected' | null;
  model: string;
  consents: Record<AiConsentType, boolean>;
  usage: { used: number; limit: number };
  quickPrompts: string[];
}

export interface Conversation {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export type ProposalStatus = 'pending' | 'accepted' | 'rejected' | 'expired' | 'failed';

export interface FoodEntryProposal {
  localDate: string;
  meal: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  name: string;
  amount: number;
  unit: 'g' | 'ml' | 'serving';
  calories: number;
  proteinG: number | null;
  fatG: number | null;
  carbsG: number | null;
  source: 'photo_estimate' | 'label_ocr' | 'user_input' | 'database';
  isEstimate: boolean;
}

export interface GoalUpdateProposal {
  calories: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  waterMl: number | null;
  reason: string;
}

export interface MemoryProposal {
  category: string;
  content: string;
}

export type Proposal = { id: string; status?: ProposalStatus } & (
  | { type: 'food_entry'; payload: FoodEntryProposal }
  | { type: 'goal_update'; payload: GoalUpdateProposal }
  | { type: 'memory_entry'; payload: MemoryProposal }
  | { type: 'planned_event'; payload: AiPlannedEventProposal }
);

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  status: 'streaming' | 'complete' | 'stopped' | 'error';
  created_at: string;
  proposals: Proposal[];
}

export interface MemoryItem {
  id: string;
  category: string;
  content: string;
  created_at: string;
  updated_at: string;
}

export const MEMORY_CATEGORY_LABELS: Record<string, string> = {
  food_preference: 'Питание',
  favorite_exercise: 'Любимые упражнения',
  disliked_exercise: 'Нелюбимые упражнения',
  limitation: 'Ограничения',
  training_preference: 'Тренировки',
  custom_goal: 'Цели',
  confirmed_fact: 'Факты',
};

export const TOOL_LABELS: Record<string, string> = {
  get_daily_nutrition: 'Смотрю дневник питания',
  get_workout_history: 'Смотрю историю тренировок',
  get_body_measurements: 'Смотрю замеры',
  get_recovery_summary: 'Смотрю восстановление',
  search_exercises: 'Ищу упражнения',
  search_products: 'Ищу продукты',
  search_recipes: 'Ищу рецепты',
  calculate_macros: 'Считаю КБЖУ',
  calculate_training_volume: 'Считаю объём нагрузки',
  get_calendar: 'Смотрю календарь',
  propose_calendar_event: 'Готовлю событие в календаре',
  propose_food_entry: 'Готовлю запись питания',
  propose_goal_update: 'Готовлю новую норму',
  propose_memory_entry: 'Готовлю запись в память',
};

export interface StreamHandlers {
  onMeta?(m: { conversationId: string; userMessageId: string; assistantMessageId: string }): void;
  onDelta(text: string): void;
  onTool?(name: string): void;
  onProposal?(p: Proposal): void;
}

export type StreamEnd =
  | { kind: 'done' }
  | { kind: 'stopped' }
  | { kind: 'error'; code: string; message: string; retryable: boolean };

/** Клиент ИИ-тренера. Ключ Gemini есть только на сервере; приложение видит лишь ответы API. */
export class CoachApi {
  constructor(private readonly api: ApiClient) {}

  status = () => this.api.get<AiStatus>('/ai/status');

  setConsent = (type: AiConsentType, granted: boolean) =>
    this.api.post<{ consents: Record<AiConsentType, boolean> }>('/ai/consents', { type, granted });

  listConversations = async () =>
    (await this.api.get<{ items: Conversation[] }>('/ai/conversations')).items;

  createConversation = () => this.api.post<Conversation>('/ai/conversations', {});

  renameConversation = (id: string, title: string) =>
    this.api.request('PATCH', `/ai/conversations/${id}`, { body: { title } });

  deleteConversation = (id: string) => this.api.request('DELETE', `/ai/conversations/${id}`);

  deleteAllConversations = () => this.api.request('DELETE', '/ai/conversations');

  messages = (id: string) =>
    this.api.get<{ conversation: Conversation; items: ChatMessage[] }>(
      `/ai/conversations/${id}/messages`,
    );

  send(conversationId: string, text: string, h: StreamHandlers, signal?: AbortSignal) {
    return this.consume(`/ai/conversations/${conversationId}/messages`, { text }, h, signal);
  }

  regenerate(conversationId: string, h: StreamHandlers, signal?: AbortSignal) {
    return this.consume(`/ai/conversations/${conversationId}/regenerate`, {}, h, signal);
  }

  decide = (id: string, decision: 'accepted' | 'rejected', resultRef?: string) =>
    this.api.post<{ id: string; status: ProposalStatus; resultRef: string | null }>(
      `/ai/proposals/${id}/decision`,
      { decision, ...(resultRef ? { resultRef } : {}) },
    );

  listMemory = async () => (await this.api.get<{ items: MemoryItem[] }>('/ai/memory')).items;
  addMemory = (category: string, content: string) =>
    this.api.post<MemoryItem>('/ai/memory', { category, content });
  editMemory = (id: string, content: string) =>
    this.api.request('PATCH', `/ai/memory/${id}`, { body: { content } });
  deleteMemory = (id: string) => this.api.request('DELETE', `/ai/memory/${id}`);
  deleteAllMemory = () => this.api.request('DELETE', '/ai/memory');

  /** Читает SSE-поток ответа и раздаёт события обработчикам. */
  private async consume(
    path: string,
    body: unknown,
    h: StreamHandlers,
    signal?: AbortSignal,
  ): Promise<StreamEnd> {
    let res: Response;
    try {
      res = await this.api.stream(path, body, { signal });
    } catch (err) {
      if (signal?.aborted) return { kind: 'stopped' };
      if (err instanceof ApiRequestError)
        return { kind: 'error', code: err.code, message: err.message, retryable: err.retryable };
      throw err;
    }
    if (!res.body) throw new NetworkError('NO_STREAM');
    const reader = res.body.getReader();
    const cancel = () => void reader.cancel().catch(() => undefined);
    signal?.addEventListener('abort', cancel);
    const decoder = new TextDecoder();
    const parser = new SseParser();
    let end: StreamEnd | null = null;
    const dispatch = (events: ReturnType<SseParser['push']>) => {
      for (const { event, data } of events) {
        const d = data as Record<string, unknown>;
        if (event === 'meta') h.onMeta?.(d as never);
        else if (event === 'delta' && typeof d.text === 'string') h.onDelta(d.text);
        else if (event === 'tool' && typeof d.name === 'string') h.onTool?.(d.name);
        else if (event === 'proposal')
          h.onProposal?.({ ...(d as unknown as Proposal), status: 'pending' });
        else if (event === 'done') end = { kind: 'done' };
        else if (event === 'error')
          end = {
            kind: 'error',
            code: String(d.code ?? 'AI_UNAVAILABLE'),
            message: String(d.message ?? 'ИИ-тренер временно недоступен'),
            retryable: d.retryable === true,
          };
      }
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        dispatch(parser.push(decoder.decode(value, { stream: true })));
      }
      dispatch(parser.flush());
    } catch (err) {
      if (!signal?.aborted)
        throw new NetworkError(err instanceof Error ? err.message : 'STREAM_ERROR');
    } finally {
      signal?.removeEventListener('abort', cancel);
    }
    if (signal?.aborted) return { kind: 'stopped' };
    return (
      end ?? {
        kind: 'error',
        code: 'STREAM_INTERRUPTED',
        message: 'Соединение прервалось. Ответ можно сгенерировать заново.',
        retryable: true,
      }
    );
  }
}

export class ProposalError extends Error {}

/**
 * Применение предложения после подтверждения пользователем. Сначала решение фиксируется на
 * сервере (повторное подтверждение вернёт ошибку и не создаст дубль), затем запись создаётся
 * в локальной базе и уходит на сервер обычной синхронизацией.
 */
export async function acceptProposal(
  coach: Pick<CoachApi, 'decide'>,
  ctx: ActionContext,
  p: Proposal,
): Promise<string | null> {
  if (p.type === 'memory_entry') {
    return (await coach.decide(p.id, 'accepted')).resultRef;
  }
  if (p.type === 'planned_event') return applyPlannedEvent(coach, ctx, p.id, p.payload);
  if (p.type === 'food_entry') {
    const entry = foodEntryFromProposal(p.payload, ctx.now());
    const id = ctx.newId();
    await coach.decide(p.id, 'accepted', id);
    await ctx.store.save('food_entries', id, entry);
    return id;
  }
  const current = await ctx.store.db.first<{
    id: string;
    goal_type: GoalData['goalType'];
    water_ml: number;
  }>(
    'SELECT id, goal_type, water_ml FROM user_goals WHERE is_active = 1 AND deleted_at IS NULL ORDER BY started_at DESC LIMIT 1',
  );
  if (!current)
    throw new ProposalError('Сначала заполни профиль: без текущей цели норму не к чему применить');
  const id = ctx.newId();
  await coach.decide(p.id, 'accepted', id);
  const goal: GoalData = {
    goalType: current.goal_type,
    calories: p.payload.calories,
    proteinG: p.payload.proteinG,
    fatG: p.payload.fatG,
    carbsG: p.payload.carbsG,
    waterMl: p.payload.waterMl ?? current.water_ml,
    manualCalories: true,
    isActive: true,
    startedAt: ctx.now().toISOString(),
  };
  await ctx.store.write(async (w) => {
    await w.patch('user_goals', current.id, { isActive: false });
    await w.save('user_goals', id, goal);
  });
  return id;
}

async function applyPlannedEvent(
  coach: Pick<CoachApi, 'decide'>,
  ctx: ActionContext,
  proposalId: string,
  e: AiPlannedEventProposal,
): Promise<string> {
  const fields = {
    kind: e.kind,
    title: e.title,
    localDate: e.localDate,
    localTime: e.localTime,
    durationMin: e.durationMin,
    remindBeforeMin: e.remindBeforeMin,
    notes: e.notes,
  };
  if (e.eventId) {
    // Событие могло ещё не прийти синхронизацией или уже быть удалено на устройстве.
    if (!(await getEvent(ctx.store.db, e.eventId)))
      throw new ProposalError('Событие не найдено в календаре на этом устройстве');
    await coach.decide(proposalId, 'accepted', e.eventId);
    if (e.remove) await deleteEvent(ctx, e.eventId);
    else await updateEvent(ctx, e.eventId, fields);
    return e.eventId;
  }
  const [id] = await addEvent(ctx, { ...fields, programDayId: null });
  await coach.decide(proposalId, 'accepted', id);
  return id!;
}

export function foodEntryFromProposal(p: FoodEntryProposal, at: Date): FoodEntryData {
  return {
    localDate: p.localDate,
    // Идентификаторы приёмов пищи в справочнике: meal-breakfast, meal-lunch и т. д.
    mealTypeId: `meal-${p.meal}`,
    productId: null,
    userProductId: null,
    recipeId: null,
    name: p.name,
    amount: p.amount,
    unit: p.unit,
    calories: p.calories,
    proteinG: p.proteinG,
    fatG: p.fatG,
    carbsG: p.carbsG,
    fiberG: null,
    sugarG: null,
    saltG: null,
    saturatedFatG: null,
    source: p.source,
    isEstimate: p.isEstimate,
    eatenAt: at.toISOString(),
  };
}
