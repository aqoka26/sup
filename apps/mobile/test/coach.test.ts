import { randomUUID } from 'node:crypto';
import type { FoodVisionItem } from '@volt/validation';
import { describe, expect, it } from 'vitest';
import type { SqlDatabase } from '../src/core/db/types';
import { ApiClient } from '../src/core/api/client';
import { acceptProposal, CoachApi, ProposalError, type Proposal } from '../src/core/ai/coach';
import { SseParser } from '../src/core/ai/sse';
import type { ActionContext } from '../src/core/data/actions';
import { setupStore } from './helpers';

const enc = new TextEncoder();

/** Ответ сервера, который приходит кусками в произвольных местах (как по сети). */
function chunkedSse(text: string, size = 7, opts: { failAfter?: number } = {}) {
  let i = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      if (opts.failAfter !== undefined && i >= opts.failAfter) {
        ctrl.error(new Error('connection reset'));
        return;
      }
      if (i >= text.length) {
        ctrl.close();
        return;
      }
      ctrl.enqueue(enc.encode(text.slice(i, i + size)));
      i += size;
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
}

const ev = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function coachWith(fetchImpl: typeof fetch) {
  const api = new ApiClient({ baseUrl: 'https://api.test/api/v1', fetch: fetchImpl });
  api.setTokenSource({ getAccessToken: async () => 'tok', forceRefresh: async () => null });
  return new CoachApi(api);
}

describe('SSE parser', () => {
  it('handles CRLF, split chunks and a final event without a blank line', () => {
    const p = new SseParser();
    expect(p.push('event: delta\r\nda')).toEqual([]);
    expect(p.push('ta: {"text":"При"}\r\n\r\nevent: delta\ndata: {"text":"вет"}')).toEqual([
      { event: 'delta', data: { text: 'При' } },
    ]);
    expect(p.flush()).toEqual([{ event: 'delta', data: { text: 'вет' } }]);
    expect(p.push(': ping\n\n')).toEqual([]);
  });
});

describe('coach streaming', () => {
  it('assembles deltas, tool steps and proposals from the stream', async () => {
    const proposal = {
      id: 'p1',
      type: 'food_entry',
      payload: {
        localDate: '2026-11-30',
        meal: 'lunch',
        name: 'Гречка',
        amount: 150,
        unit: 'g',
        calories: 165,
      },
    };
    const body =
      ev('meta', { conversationId: 'c1', userMessageId: 'u1', assistantMessageId: 'a1' }) +
      ev('tool', { name: 'search_products' }) +
      ev('proposal', proposal) +
      ev('delta', { text: 'Записал ' }) +
      ev('delta', { text: 'гречку.' }) +
      ev('done', { messageId: 'a1' });
    const seen: { url: string; headers: Headers; body: string }[] = [];
    const coach = coachWith(async (url, init) => {
      seen.push({
        url: String(url),
        headers: new Headers(init?.headers),
        body: String(init?.body),
      });
      return chunkedSse(body);
    });
    let text = '';
    const tools: string[] = [];
    const proposals: Proposal[] = [];
    const end = await coach.send('c1', 'Запиши гречку', {
      onDelta: (t) => (text += t),
      onTool: (n) => tools.push(n),
      onProposal: (p) => proposals.push(p),
    });
    expect(end).toEqual({ kind: 'done' });
    expect(text).toBe('Записал гречку.');
    expect(tools).toEqual(['search_products']);
    expect(proposals[0]).toMatchObject({ id: 'p1', status: 'pending' });
    expect(seen[0]!.url).toBe('https://api.test/api/v1/ai/conversations/c1/messages');
    expect(seen[0]!.headers.get('Accept')).toBe('text/event-stream');
    expect(seen[0]!.headers.get('Authorization')).toBe('Bearer tok');
    expect(JSON.parse(seen[0]!.body)).toEqual({ text: 'Запиши гречку' });
  });

  it('reports a server error event, an HTTP error and a broken stream', async () => {
    const errored = await coachWith(async () =>
      chunkedSse(
        ev('delta', { text: 'Нач' }) +
          ev('error', { code: 'AI_UNAVAILABLE', message: 'Недоступен', retryable: true }),
      ),
    ).send('c1', 'x', { onDelta: () => undefined });
    expect(errored).toEqual({
      kind: 'error',
      code: 'AI_UNAVAILABLE',
      message: 'Недоступен',
      retryable: true,
    });

    const limited = await coachWith(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'AI_LIMIT_REACHED',
              message: 'Лимит',
              retryable: false,
              request_id: 'r',
            },
          }),
          { status: 429 },
        ),
    ).send('c1', 'x', { onDelta: () => undefined });
    expect(limited).toMatchObject({ kind: 'error', code: 'AI_LIMIT_REACHED' });

    const cut = await coachWith(async () => chunkedSse(ev('delta', { text: 'обрыв' }))).send(
      'c1',
      'x',
      {
        onDelta: () => undefined,
      },
    );
    expect(cut).toMatchObject({ kind: 'error', code: 'STREAM_INTERRUPTED' });

    await expect(
      coachWith(async () => chunkedSse(ev('delta', { text: 'обрыв' }), 5, { failAfter: 2 })).send(
        'c1',
        'x',
        {
          onDelta: () => undefined,
        },
      ),
    ).rejects.toThrow('connection reset');
  });

  it('stops reading when the user presses stop', async () => {
    const ctrl = new AbortController();
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(ev('delta', { text: 'Первая часть' })));
      },
    });
    let text = '';
    const end = await coachWith(async () => new Response(stream)).send(
      'c1',
      'x',
      {
        onDelta: (t) => {
          text += t;
          ctrl.abort();
        },
      },
      ctrl.signal,
    );
    expect(end).toEqual({ kind: 'stopped' });
    expect(text).toBe('Первая часть');
  });
});

describe('applying proposals', () => {
  async function ctx() {
    const { store, clock } = await setupStore();
    const actions: ActionContext = {
      store,
      newId: randomUUID,
      now: clock.now,
      timeZone: 'Europe/Moscow',
    };
    const decisions: { id: string; decision: string; ref?: string }[] = [];
    const coach = {
      decide: async (id: string, decision: 'accepted' | 'rejected', ref?: string) => {
        decisions.push({ id, decision, ref });
        if (decisions.filter((d) => d.id === id).length > 1) throw new Error('CONFLICT');
        return { id, status: decision, resultRef: ref ?? null };
      },
    };
    return { store, actions, coach, decisions };
  }

  it('creates a diary entry once, with unknown macros left unknown', async () => {
    const { store, actions, coach, decisions } = await ctx();
    const p: Proposal = {
      id: 'p1',
      type: 'food_entry',
      payload: {
        localDate: '2026-11-27',
        meal: 'breakfast',
        name: 'Овсянка',
        amount: 1,
        unit: 'serving',
        calories: 320,
        proteinG: 11,
        fatG: null,
        carbsG: 54,
        source: 'photo_estimate',
        isEstimate: true,
      },
    };
    const id = await acceptProposal(coach, actions, p);
    expect(decisions).toEqual([{ id: 'p1', decision: 'accepted', ref: id }]);
    const row = await store.db.first<Record<string, unknown>>(
      'SELECT * FROM food_entries WHERE id = ?',
      [id],
    );
    expect(row).toMatchObject({
      meal_type_id: 'meal-breakfast',
      calories: 320,
      fat_g: null,
      is_estimate: 1,
      source: 'photo_estimate',
    });
    const outbox = await store.db.all('SELECT entity FROM outbox');
    expect(outbox).toEqual([{ entity: 'food_entries' }]);
    // Повторное нажатие: сервер отклоняет, второй записи нет.
    await expect(acceptProposal(coach, actions, p)).rejects.toThrow('CONFLICT');
    expect(await store.db.all('SELECT id FROM food_entries')).toHaveLength(1);
  });

  it('replaces the active goal keeping its type and water when not proposed', async () => {
    const { store, actions, coach } = await ctx();
    const p: Proposal = {
      id: 'g1',
      type: 'goal_update',
      payload: {
        calories: 2300,
        proteinG: 150,
        fatG: 70,
        carbsG: 265,
        waterMl: null,
        reason: 'Плато две недели',
      },
    };
    await expect(acceptProposal(coach, actions, p)).rejects.toBeInstanceOf(ProposalError);

    const oldId = randomUUID();
    await store.save('user_goals', oldId, {
      goalType: 'fat_loss',
      calories: 2100,
      proteinG: 150,
      fatG: 60,
      carbsG: 230,
      waterMl: 2600,
      manualCalories: false,
      isActive: true,
      startedAt: '2026-11-01T00:00:00.000Z',
    });
    const id = await acceptProposal(coach, actions, { ...p, id: 'g2' });
    const goals = await store.db.all<{
      id: string;
      is_active: number;
      calories: number;
      water_ml: number;
      goal_type: string;
    }>('SELECT id, is_active, calories, water_ml, goal_type FROM user_goals ORDER BY started_at');
    expect(goals).toEqual([
      { id: oldId, is_active: 0, calories: 2100, water_ml: 2600, goal_type: 'fat_loss' },
      { id, is_active: 1, calories: 2300, water_ml: 2600, goal_type: 'fat_loss' },
    ]);
  });
});

describe('markdown', () => {
  it('parses headings, lists, emphasis and keeps unfinished markers as text', async () => {
    const { parseMarkdown, parseInline, plainText } = await import('../src/core/ai/markdown');
    const blocks = parseMarkdown(
      '## План\n\nБелок **1.6–2.2 г/кг** в _день_.\n* Завтрак\n  * яйца\n1. Шаг\n---\nКонец `код`',
    );
    expect(blocks.map((b) => b.kind)).toEqual([
      'heading',
      'paragraph',
      'bullet',
      'bullet',
      'bullet',
      'rule',
      'paragraph',
    ]);
    expect(blocks[1]).toEqual({
      kind: 'paragraph',
      spans: [
        { text: 'Белок ' },
        { text: '1.6–2.2 г/кг', bold: true },
        { text: ' в ' },
        { text: 'день', italic: true },
        { text: '.' },
      ],
    });
    expect(blocks[3]).toMatchObject({ kind: 'bullet', depth: 1, marker: '•' });
    expect(blocks[4]).toMatchObject({ kind: 'bullet', marker: '1.' });
    expect(parseInline('пишу **незакон')).toEqual([{ text: 'пишу **незакон' }]);
    expect(parseInline('snake_case_name')).toEqual([{ text: 'snake_case_name' }]);
    expect(plainText('**Итог:** 2 г/кг\n- пункт')).toBe('Итог: 2 г/кг\n– пункт');
  });
});

describe('food photo drafts', () => {
  const item = (over: Record<string, unknown> = {}) =>
    ({
      name: 'Йогурт греческий 2%',
      brand: null,
      source: 'label_ocr',
      nutrition_basis: 'per_100g',
      portion_grams: { estimated: 140, min: 140, max: 140 },
      nutrition: { calories: 92.4, protein: 11.9, fats: 2.8, carbs: 4.9 },
      nutrition_per_100g: { calories: 66, protein: 8.5, fats: 2, carbs: null },
      calorie_range: null,
      ingredients: [],
      allergens: ['молоко'],
      allergens_verified: false,
      confidence: 'high',
      is_estimate: false,
      requires_confirmation: true,
      warnings: [],
      clarifying_questions: [],
      ...over,
    }) as FoodVisionItem;

  it('computes from per-100 g values, keeps unknowns unknown and rescales by weight', async () => {
    const { draftFromVision, setDraftGrams } = await import('../src/core/ai/vision');
    const d = draftFromVision(item());
    expect(d).toMatchObject({
      grams: 140,
      calories: 92.4,
      proteinG: 11.9,
      fatG: 2.8,
      carbsG: null,
      source: 'label_ocr',
      isEstimate: false,
    });
    expect(setDraftGrams(d, 200)).toMatchObject({
      calories: 132,
      proteinG: 17,
      fatG: 4,
      carbsG: null,
    });

    const plate = draftFromVision(
      item({
        source: 'photo_estimate',
        nutrition_per_100g: null,
        is_estimate: true,
        nutrition: { calories: 420, protein: 30, fats: 14, carbs: 43 },
        portion_grams: { estimated: 250, min: 200, max: 320 },
      }),
    );
    expect(setDraftGrams(plate, 125)).toMatchObject({
      calories: 210,
      proteinG: 15,
      fatG: 7,
      carbsG: 21.5,
      isEstimate: true,
    });
  });

  it('saves edited drafts as diary entries and refuses entries without calories', async () => {
    const { draftFromVision, saveVisionDrafts, VisionDraftError } =
      await import('../src/core/ai/vision');
    const { store, clock } = await setupStore();
    const ctx: ActionContext = { store, newId: randomUUID, now: clock.now, timeZone: 'UTC' };
    const where = { localDate: '2026-11-27', mealTypeId: 'meal-snack' };
    await expect(
      saveVisionDrafts(ctx, [{ ...draftFromVision(item()), calories: null }], where),
    ).rejects.toBeInstanceOf(VisionDraftError);
    expect(await store.db.all('SELECT id FROM food_entries')).toEqual([]);
    const [id = ''] = await saveVisionDrafts(ctx, [draftFromVision(item())], where);
    const row = await store.db.first<Record<string, unknown>>(
      'SELECT * FROM food_entries WHERE id = ?',
      [id],
    );
    expect(row).toMatchObject({
      amount: 140,
      unit: 'g',
      calories: 92.4,
      carbs_g: null,
      source: 'label_ocr',
      meal_type_id: 'meal-snack',
    });
  });
});

describe('AI programs and meal plans on the device', () => {
  const userProgram = {
    id: 'up-1',
    name: 'Моя ИИ-программа',
    description: null,
    splitType: 'full_body',
    goalType: 'muscle_gain',
    durationWeeks: 6,
    level: 'beginner',
    locations: [],
    daysPerWeek: 1,
    owner: 'user',
    updatedAt: '2026-12-01T00:00:00.000Z',
    days: [{ id: 'd1', dayIndex: 0, name: 'День 1', exercises: [] }],
  };

  it('keeps own programs when the built-in catalog is refreshed and drops deleted ones on sync', async () => {
    const { listPrograms, saveCatalog } = await import('../src/core/training/catalog');
    const { refreshUserPrograms, isUserProgram } = await import('../src/core/ai/plans');
    const { store } = await setupStore();
    const db = store.db as unknown as SqlDatabase;
    let served = [userProgram];
    const api = new ApiClient({
      baseUrl: 'https://api.test/api/v1',
      fetch: async () => Response.json({ items: served }),
    });
    api.setTokenSource({ getAccessToken: async () => 'tok', forceRefresh: async () => null });
    expect(await refreshUserPrograms(api, db)).toBe(true);
    expect(await refreshUserPrograms(api, db)).toBe(false);
    await saveCatalog(db, {
      version: 'v1',
      muscleGroups: [],
      equipment: [],
      exercises: [],
      programs: [],
    });
    const programs = await listPrograms(db);
    expect(programs.map((p) => p.id)).toEqual(['up-1']);
    expect(isUserProgram(programs[0]!)).toBe(true);
    served = [];
    expect(await refreshUserPrograms(api, db)).toBe(true);
    expect(await listPrograms(db)).toEqual([]);
  });

  it('logs a planned meal as an estimated serving in the right meal', async () => {
    const { logPlanMeal } = await import('../src/core/ai/plans');
    const { store, clock } = await setupStore();
    const ctx: ActionContext = { store, newId: randomUUID, now: clock.now, timeZone: 'UTC' };
    const id = await logPlanMeal(
      ctx,
      {
        meal: 'dinner',
        name: 'Гречка с курицей',
        ingredients: [{ name: 'Гречка', grams: 80 }],
        calories: 520.4,
        proteinG: 42,
        fatG: 12,
        carbsG: 60,
        substitutions: [],
      },
      '2026-11-28',
    );
    const row = await store.db.first<Record<string, unknown>>(
      'SELECT * FROM food_entries WHERE id = ?',
      [id],
    );
    expect(row).toMatchObject({
      meal_type_id: 'meal-dinner',
      local_date: '2026-11-28',
      unit: 'serving',
      calories: 520,
      is_estimate: 1,
      source: 'recipe',
    });
  });
});
