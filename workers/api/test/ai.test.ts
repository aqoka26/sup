import { afterEach, describe, expect, it, vi } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import type { Env } from '../src/env';
import { historyContents } from '../src/ai/chat';
import { GeminiClient, parseSseEvent, type GenerateChunk } from '../src/ai/gemini';
import { call, guest, registered } from './helpers';

const DB = (env as unknown as Env).DB;
const API = 'https://api.test/api/v1';

/** Ответ Gemini в формате SSE, как его отдаёт Google: события через CRLF. */
const sse = (chunks: GenerateChunk[]) =>
  new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\r\n\r\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });
const textChunk = (text: string, finishReason?: string): GenerateChunk => ({
  candidates: [
    { content: { role: 'model', parts: [{ text }] }, ...(finishReason ? { finishReason } : {}) },
  ],
});
const callChunk = (name: string, args: Record<string, unknown>): GenerateChunk => ({
  candidates: [
    {
      content: {
        role: 'model',
        parts: [{ functionCall: { name, args }, thoughtSignature: 'sig-1' }],
      },
    },
  ],
});
const usage = (p: number, o: number): GenerateChunk => ({
  candidates: [{ content: { role: 'model', parts: [] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: p, candidatesTokenCount: o, totalTokenCount: p + o },
});

type Script = (url: string, body: Record<string, unknown>) => Response;

/** Подменяет fetch: запросы к Gemini обслуживает сценарий, тела запросов сохраняются. */
function fakeGemini(script: Script) {
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('generativelanguage.googleapis.com'))
      throw new Error(`unexpected fetch ${url}`);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    requests.push({ url, body });
    return script(url, body);
  });
  return requests;
}

/** Читает SSE-ответ сервера целиком и разбирает на события. */
async function chat(token: string, path: string, body?: unknown) {
  const r = await rawCall(path, token, body);
  const text = await r.text();
  const events = text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const ev = /event: (.*)/.exec(block)?.[1] ?? 'message';
      const data = /data: (.*)/.exec(block)?.[1];
      return { event: ev, data: data ? (JSON.parse(data) as Record<string, unknown>) : null };
    });
  return { status: r.status, events, text };
}

async function rawCall(path: string, token: string, body?: unknown) {
  const worker = (exports as unknown as { default: Fetcher }).default;
  return worker.fetch(
    new Request(`${API}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'CF-Connecting-IP': `203.0.113.${Math.floor(Math.random() * 250)}`,
      },
      body: JSON.stringify(body ?? {}),
    }),
  );
}

async function readyUser() {
  const u = await registered();
  const c = await call('/ai/consents', {
    token: u.accessToken,
    body: { type: 'ai_processing', granted: true },
  });
  expect(c.json.consents.ai_processing).toBe(true);
  const conv = await call('/ai/conversations', { token: u.accessToken, body: {} });
  expect(conv.status).toBe(201);
  return { ...u, conversationId: conv.json.id as string };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Gemini client', () => {
  it('parses CRLF-separated SSE events including the last one without a trailing blank line', async () => {
    const body = `data: ${JSON.stringify(textChunk('При'))}\r\n\r\ndata: ${JSON.stringify(textChunk('вет', 'STOP'))}`;
    const client = new GeminiClient('k', 'https://g.test', async () => new Response(body));
    const parts: string[] = [];
    for await (const ch of client.stream('m', { contents: [] })) {
      parts.push(
        ch.candidates?.[0]?.content?.parts?.map((p) => ('text' in p ? p.text : '')).join('') ?? '',
      );
    }
    expect(parts.join('')).toBe('Привет');
    expect(parseSseEvent(': comment')).toBeNull();
  });

  it('sends the key only in a header and asks for low thinking', async () => {
    const seen: { url: string; headers: Headers; body: string }[] = [];
    const client = new GeminiClient('secret-key', 'https://g.test', async (i, init) => {
      seen.push({ url: String(i), headers: new Headers(init?.headers), body: String(init?.body) });
      return new Response(JSON.stringify(textChunk('ok')));
    });
    await client.generate('gemini-x', { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] });
    expect(seen[0]!.url).toBe('https://g.test/v1beta/models/gemini-x:generateContent');
    expect(seen[0]!.url).not.toContain('secret-key');
    expect(seen[0]!.headers.get('x-goog-api-key')).toBe('secret-key');
    expect(JSON.parse(seen[0]!.body).generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'low',
    });
  });
});

describe('chat history', () => {
  it('starts with a user turn, merges same-role neighbours and drops empty answers', () => {
    const h = historyContents([
      { role: 'assistant', content: 'приветствие' },
      { role: 'user', content: 'вопрос 1' },
      { role: 'assistant', content: '' },
      { role: 'user', content: 'вопрос 2' },
      { role: 'assistant', content: 'ответ' },
      { role: 'user', content: 'вопрос 3' },
    ]);
    expect(h.map((c) => c.role)).toEqual(['user', 'model', 'user']);
    expect(h[0]!.parts.map((p) => ('text' in p ? p.text : '')).join('')).toBe(
      'вопрос 1\n\nвопрос 2',
    );
  });

  it('keeps the most recent messages within the character budget', () => {
    const msgs = Array.from({ length: 10 }, (_, i) => ({
      role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant',
      content: `${i}`.padEnd(100, 'x'),
    }));
    const h = historyContents(msgs, 350);
    expect(h.length).toBeLessThanOrEqual(3);
    expect(h[0]!.role).toBe('user');
  });
});

describe('AI coach API', () => {
  it('reports status and requires registration and consent', async () => {
    const g = await guest();
    const st = await call('/ai/status', { token: g.accessToken });
    expect(st.json).toMatchObject({ available: false, reason: 'guest' });
    expect((await call('/ai/conversations', { token: g.accessToken })).status).toBe(403);

    const u = await registered();
    const conv = await call('/ai/conversations', { token: u.accessToken, body: {} });
    const r = await call(`/ai/conversations/${conv.json.id}/messages`, {
      token: u.accessToken,
      body: { text: 'привет' },
    });
    expect(r.status).toBe(403);
    expect(r.json.error.code).toBe('AI_CONSENT_REQUIRED');
    const msgs = await call(`/ai/conversations/${conv.json.id}/messages`, { token: u.accessToken });
    expect(msgs.json.items).toEqual([]);
  });

  it('streams an answer after a tool round and stores the dialogue', async () => {
    const u = await readyUser();
    let n = 0;
    const requests = fakeGemini(() =>
      n++ === 0
        ? sse([callChunk('get_daily_nutrition', {}), usage(100, 5)])
        : sse([textChunk('Сегодня записей '), textChunk('нет.'), usage(150, 10)]),
    );
    const r = await chat(u.accessToken, `/ai/conversations/${u.conversationId}/messages`, {
      text: 'Что я сегодня ел?',
    });
    expect(r.status).toBe(200);
    expect(r.events.map((e) => e.event)).toEqual(['meta', 'tool', 'delta', 'delta', 'done']);
    expect(r.events.find((e) => e.event === 'tool')!.data).toEqual({ name: 'get_daily_nutrition' });

    // Контекст передан отдельным блоком данных, ключа в теле нет.
    const first = requests[0]!.body as {
      systemInstruction: { parts: { text: string }[] };
      contents: unknown[];
    };
    expect(first.systemInstruction.parts[0]!.text).toContain('<user_context>');
    expect(JSON.stringify(requests[0]!.body)).not.toContain('test-gemini-key');
    // Во втором раунде модель получила свой вызов (с подписью) и результат инструмента.
    const second = requests[1]!.body as {
      contents: { role: string; parts: Record<string, unknown>[] }[];
    };
    const modelTurn = second.contents.at(-2)!;
    expect(modelTurn.role).toBe('model');
    expect(modelTurn.parts[0]).toMatchObject({ thoughtSignature: 'sig-1' });
    expect(second.contents.at(-1)!.parts[0]).toHaveProperty(
      'functionResponse.name',
      'get_daily_nutrition',
    );

    const msgs = await call(`/ai/conversations/${u.conversationId}/messages`, {
      token: u.accessToken,
    });
    expect(
      msgs.json.items.map((m: { role: string; content: string; status: string }) => [
        m.role,
        m.content,
        m.status,
      ]),
    ).toEqual([
      ['user', 'Что я сегодня ел?', 'complete'],
      ['assistant', 'Сегодня записей нет.', 'complete'],
    ]);
    expect(msgs.json.conversation.title).toBe('Что я сегодня ел?');

    const used = await DB.prepare(
      `SELECT status, input_tokens, output_tokens FROM ai_usage WHERE user_id = ?`,
    )
      .bind(u.user.id)
      .all();
    expect(used.results).toEqual([{ status: 'committed', input_tokens: 250, output_tokens: 15 }]);
  });

  it('creates a food proposal that the user accepts once', async () => {
    const u = await readyUser();
    let n = 0;
    fakeGemini(() =>
      n++ === 0
        ? sse([
            callChunk('propose_food_entry', {
              meal: 'breakfast',
              name: 'Творог 5%',
              amount: 200,
              unit: 'g',
              calories: 242,
              protein_g: 34.4,
              fat_g: 10,
              carbs_g: 3.6,
              is_estimate: false,
              source: 'database',
            }),
          ])
        : sse([textChunk('Подтверди запись в приложении.', 'STOP')]),
    );
    const r = await chat(u.accessToken, `/ai/conversations/${u.conversationId}/messages`, {
      text: 'Запиши творог на завтрак',
    });
    const proposal = r.events.find((e) => e.event === 'proposal')!.data as {
      id: string;
      payload: unknown;
    };
    expect(proposal.payload).toMatchObject({
      meal: 'breakfast',
      calories: 242,
      source: 'database',
      isEstimate: false,
    });

    const pending = await call('/ai/proposals?status=pending', { token: u.accessToken });
    expect(pending.json.items.map((p: { id: string }) => p.id)).toEqual([proposal.id]);

    const ok = await call(`/ai/proposals/${proposal.id}/decision`, {
      token: u.accessToken,
      body: { decision: 'accepted', resultRef: 'local-entry-1' },
    });
    expect(ok.json).toEqual({ id: proposal.id, status: 'accepted', resultRef: 'local-entry-1' });
    const again = await call(`/ai/proposals/${proposal.id}/decision`, {
      token: u.accessToken,
      body: { decision: 'rejected' },
    });
    expect(again.status).toBe(409);

    // Чужой пользователь не видит и не решает предложение.
    const other = await registered();
    const foreign = await call(`/ai/proposals/${proposal.id}/decision`, {
      token: other.accessToken,
      body: { decision: 'accepted' },
    });
    expect(foreign.status).toBe(404);

    const msgs = await call(`/ai/conversations/${u.conversationId}/messages`, {
      token: u.accessToken,
    });
    expect(msgs.json.items[1].proposals[0]).toMatchObject({ id: proposal.id, status: 'accepted' });
  });

  it('reads the calendar and proposes moving an event', async () => {
    const u = await readyUser();
    const now = new Date().toISOString();
    const today = now.slice(0, 10);
    await DB.prepare(
      `INSERT INTO planned_events (id, user_id, kind, title, local_date, local_time, duration_min, remind_before_min, created_at, updated_at)
       VALUES ('ev-1', ?, 'workout', 'Ноги', ?, '18:00', 60, 30, ?, ?)`,
    )
      .bind(u.user.id, today, now, now)
      .run();
    let n = 0;
    const requests = fakeGemini(() =>
      n++ === 0
        ? sse([callChunk('get_calendar', {})])
        : n === 2
          ? sse([callChunk('propose_calendar_event', { event_id: 'ev-1', time: '07:30' })])
          : sse([textChunk('Перенёс на утро, подтверди.', 'STOP')]),
    );
    const r = await chat(u.accessToken, `/ai/conversations/${u.conversationId}/messages`, {
      text: 'Перенеси тренировку на утро',
    });
    expect(r.status).toBe(200);
    const system = (requests[0]!.body as { systemInstruction: { parts: { text: string }[] } })
      .systemInstruction.parts[0]!.text;
    expect(system).toContain('"upcoming_events"');
    expect(system).toContain('Ноги');
    const toolReply = JSON.stringify(requests[1]!.body);
    expect(toolReply).toContain('ev-1');
    const proposal = r.events.find((e) => e.event === 'proposal')!.data as {
      type: string;
      payload: Record<string, unknown>;
    };
    expect(proposal.type).toBe('planned_event');
    // Не указанные поля берутся из существующего события.
    expect(proposal.payload).toMatchObject({
      eventId: 'ev-1',
      remove: false,
      kind: 'workout',
      title: 'Ноги',
      localDate: today,
      localTime: '07:30',
      durationMin: 60,
      remindBeforeMin: 30,
    });
  });

  it('offers the memory tool only with memory consent and stores accepted memory', async () => {
    const u = await readyUser();
    let tools: string[] = [];
    let n = 0;
    fakeGemini((_url, body) => {
      const decl =
        (body.tools as { functionDeclarations: { name: string }[] }[] | undefined)?.[0]
          ?.functionDeclarations ?? [];
      if (n === 0) tools = decl.map((d) => d.name);
      return n++ % 2 === 0
        ? sse([
            callChunk('propose_memory_entry', {
              category: 'food_preference',
              content: 'Не ест рыбу',
            }),
          ])
        : sse([textChunk('Готово.', 'STOP')]);
    });
    const r1 = await chat(u.accessToken, `/ai/conversations/${u.conversationId}/messages`, {
      text: 'Запомни: я не ем рыбу',
    });
    expect(tools).not.toContain('propose_memory_entry');
    // Модель вызвала недоступный инструмент — предложение не создаётся.
    expect(r1.events.some((e) => e.event === 'proposal')).toBe(false);

    await call('/ai/consents', {
      token: u.accessToken,
      body: { type: 'ai_memory', granted: true },
    });
    n = 0;
    const r2 = await chat(u.accessToken, `/ai/conversations/${u.conversationId}/messages`, {
      text: 'Запомни: я не ем рыбу',
    });
    expect(tools).toContain('propose_memory_entry');
    const p = r2.events.find((e) => e.event === 'proposal')!.data as { id: string };
    const ok = await call(`/ai/proposals/${p.id}/decision`, {
      token: u.accessToken,
      body: { decision: 'accepted' },
    });
    expect(ok.json.status).toBe('accepted');

    const mem = await call('/ai/memory', { token: u.accessToken });
    expect(mem.json.items).toHaveLength(1);
    expect(mem.json.items[0]).toMatchObject({
      category: 'food_preference',
      content: 'Не ест рыбу',
    });
    const edit = await call(`/ai/memory/${mem.json.items[0].id}`, {
      token: u.accessToken,
      method: 'PATCH',
      body: { content: 'Не ест рыбу и морепродукты' },
    });
    expect(edit.status).toBe(200);
    const del = await call(`/ai/memory/${mem.json.items[0].id}`, {
      token: u.accessToken,
      method: 'DELETE',
    });
    expect(del.status).toBe(204);
    expect((await call('/ai/memory', { token: u.accessToken })).json.items).toEqual([]);
  });

  it('enforces the daily request limit before calling Gemini', async () => {
    const u = await readyUser();
    await DB.prepare(
      `INSERT INTO ai_usage_limits (user_id, daily_requests, updated_at) VALUES (?, 1, ?)`,
    )
      .bind(u.user.id, new Date().toISOString())
      .run();
    const requests = fakeGemini(() => sse([textChunk('Ответ', 'STOP')]));
    const first = await chat(u.accessToken, `/ai/conversations/${u.conversationId}/messages`, {
      text: 'раз',
    });
    expect(first.events.at(-1)!.event).toBe('done');
    const second = await call(`/ai/conversations/${u.conversationId}/messages`, {
      token: u.accessToken,
      body: { text: 'два' },
    });
    expect(second.status).toBe(429);
    expect(second.json.error.code).toBe('AI_LIMIT_REACHED');
    expect(requests).toHaveLength(1);
    const msgs = await call(`/ai/conversations/${u.conversationId}/messages`, {
      token: u.accessToken,
    });
    expect(msgs.json.items.map((m: { content: string }) => m.content)).toEqual(['раз', 'Ответ']);
    const st = await call('/ai/status', { token: u.accessToken });
    expect(st.json.usage).toEqual({ used: 1, limit: 1 });
  });

  it('retries an overloaded model, then falls back to the lite model', async () => {
    const u = await readyUser();
    const requests = fakeGemini((url) =>
      url.includes('flash-lite')
        ? sse([textChunk('Ответ запасной модели', 'STOP')])
        : new Response('{"error":{"code":503}}', { status: 503 }),
    );
    const r = await chat(u.accessToken, `/ai/conversations/${u.conversationId}/messages`, {
      text: 'привет',
    });
    expect(r.events.at(-1)!.event).toBe('done');
    expect(requests.filter((q) => !q.url.includes('flash-lite'))).toHaveLength(3);
    const row = await DB.prepare(
      `SELECT model FROM ai_messages WHERE conversation_id = ? AND role = 'assistant'`,
    )
      .bind(u.conversationId)
      .first<{ model: string }>();
    expect(row!.model).toMatch(/^gemini-flash-lite-latest#p\d+$/);
  }, 20_000);

  it('reports an upstream failure as an error event and releases the reservation', async () => {
    const u = await readyUser();
    fakeGemini(() => new Response('{"error":{"code":400}}', { status: 400 }));
    const r = await chat(u.accessToken, `/ai/conversations/${u.conversationId}/messages`, {
      text: 'привет',
    });
    expect(r.events.at(-1)).toMatchObject({ event: 'error', data: { code: 'AI_UNAVAILABLE' } });
    const used = await DB.prepare(`SELECT status FROM ai_usage WHERE user_id = ?`)
      .bind(u.user.id)
      .first();
    expect(used).toEqual({ status: 'released' });
    const msgs = await call(`/ai/conversations/${u.conversationId}/messages`, {
      token: u.accessToken,
    });
    expect(msgs.json.items[1]).toMatchObject({ role: 'assistant', status: 'error' });
  });

  it('regenerates the last answer and deletes conversations completely', async () => {
    const u = await readyUser();
    let n = 0;
    fakeGemini(() => sse([textChunk(`Ответ ${++n}`, 'STOP')]));
    await chat(u.accessToken, `/ai/conversations/${u.conversationId}/messages`, { text: 'вопрос' });
    const re = await chat(u.accessToken, `/ai/conversations/${u.conversationId}/regenerate`);
    expect(re.events.at(-1)!.event).toBe('done');
    const msgs = await call(`/ai/conversations/${u.conversationId}/messages`, {
      token: u.accessToken,
    });
    expect(msgs.json.items.map((m: { content: string }) => m.content)).toEqual([
      'вопрос',
      'Ответ 2',
    ]);

    const rename = await call(`/ai/conversations/${u.conversationId}`, {
      token: u.accessToken,
      method: 'PATCH',
      body: { title: 'Белок' },
    });
    expect(rename.status).toBe(200);
    const list = await call('/ai/conversations', { token: u.accessToken });
    expect(list.json.items[0].title).toBe('Белок');

    expect(
      (
        await call(`/ai/conversations/${u.conversationId}`, {
          token: u.accessToken,
          method: 'DELETE',
        })
      ).status,
    ).toBe(204);
    const left = await DB.prepare(`SELECT count(*) AS n FROM ai_messages WHERE conversation_id = ?`)
      .bind(u.conversationId)
      .first<{ n: number }>();
    expect(left!.n).toBe(0);
    expect(
      (await call(`/ai/conversations/${u.conversationId}/messages`, { token: u.accessToken }))
        .status,
    ).toBe(404);
  });
});

describe('food photo recognition', () => {
  const label = {
    items: [
      {
        name: 'Йогурт греческий 2%',
        brand: null,
        source: 'label_ocr',
        nutrition_basis: 'per_100g',
        portion_grams: null,
        nutrition: null,
        nutrition_per_100g: { calories: 66, protein: 8.5, fats: 2, carbs: 3.5 },
        calorie_range: { min: 80, max: 60 },
        ingredients: ['молоко', 'закваска'],
        allergens: ['молоко'],
        allergens_verified: true,
        confidence: 'high',
        is_estimate: false,
        requires_confirmation: false,
        warnings: [],
        clarifying_questions: [],
      },
    ],
    unrecognized_reason: null,
  };
  const image = new Uint8Array(2048).fill(7);

  async function post(token: string, mode: string, body: BodyInit, type = 'image/jpeg') {
    const worker = (exports as unknown as { default: Fetcher }).default;
    const res = await worker.fetch(
      new Request(`${API}/ai/vision/food?mode=${mode}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': type,
          'CF-Connecting-IP': '203.0.113.200',
        },
        body,
      }),
    );
    return {
      status: res.status,
      json: (await res.json()) as Record<string, unknown> & { error?: { code: string } },
    };
  }

  it('sends the image inline with a response schema and normalizes the result', async () => {
    const u = await readyUser();
    const requests = fakeGemini(() =>
      Response.json({
        candidates: [
          {
            content: { role: 'model', parts: [{ text: JSON.stringify(label) }] },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 200 },
      }),
    );
    const r = await post(u.accessToken, 'label', image);
    expect(r.status).toBe(200);
    const item = (r.json.items as Record<string, unknown>[])[0]!;
    expect(item).toMatchObject({
      name: 'Йогурт греческий 2%',
      nutrition_per_100g: { calories: 66, protein: 8.5 },
      calorie_range: { min: 60, max: 80 },
      allergens_verified: false,
      requires_confirmation: true,
    });
    const body = requests[0]!.body as {
      contents: { parts: Record<string, { mimeType?: string; data?: string }>[] }[];
      generationConfig: { responseMimeType: string; responseSchema: unknown };
    };
    expect(requests[0]!.url).toContain(':generateContent');
    expect(body.contents[0]!.parts[0]!.inlineData).toMatchObject({ mimeType: 'image/jpeg' });
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    const used = await DB.prepare(`SELECT feature, status FROM ai_usage WHERE user_id = ?`)
      .bind(u.user.id)
      .first();
    expect(used).toEqual({ feature: 'label_photo', status: 'committed' });
  });

  it('rejects non-images, invalid model output and enforces the photo limit', async () => {
    const u = await readyUser();
    expect((await post(u.accessToken, 'plate', 'hello', 'text/plain')).status).toBe(400);
    fakeGemini(() =>
      Response.json({
        candidates: [{ content: { role: 'model', parts: [{ text: '{"items":[{"name":1}]}' }] } }],
      }),
    );
    const bad = await post(u.accessToken, 'plate', image);
    expect(bad.status).toBe(503);
    expect(bad.json.error!.code).toBe('AI_UNAVAILABLE');
    // Неудачный разбор не списывается с лимита.
    expect(
      await DB.prepare(`SELECT status FROM ai_usage WHERE user_id = ?`).bind(u.user.id).first(),
    ).toEqual({
      status: 'released',
    });

    await DB.prepare(
      `INSERT INTO ai_usage_limits (user_id, daily_photo_analyses, updated_at) VALUES (?, 0, ?)`,
    )
      .bind(u.user.id, new Date().toISOString())
      .run();
    const limited = await post(u.accessToken, 'plate', image);
    expect(limited.status).toBe(429);
  });
});

describe('workout and meal plan generators', () => {
  const draft = (exerciseId: string) => ({
    name: 'Сплит на 2 дня',
    description: null,
    goalType: 'muscle_gain',
    splitType: 'upper_lower',
    durationWeeks: 6,
    level: 'beginner',
    days: [
      {
        name: 'Верх',
        exercises: [
          {
            exerciseId,
            sets: 3,
            repMin: 8,
            repMax: 12,
            targetRpe: 8,
            targetRir: null,
            restSec: 90,
            notes: null,
          },
          {
            exerciseId: 'made_up_exercise',
            sets: 3,
            repMin: 8,
            repMax: 12,
            targetRpe: null,
            targetRir: 2,
            restSec: 90,
            notes: null,
          },
        ],
      },
      {
        name: 'Низ',
        exercises: [
          {
            exerciseId,
            sets: 2,
            repMin: 10,
            repMax: 15,
            targetRpe: null,
            targetRir: 2,
            restSec: 60,
            notes: 'Медленно',
          },
        ],
      },
    ],
    progressionRules: ['Двойная прогрессия'],
    safetyNotes: [],
  });

  it('generates a program only from available catalog exercises, then saves and lists it', async () => {
    const u = await readyUser();
    const ex = await DB.prepare(
      `SELECT id FROM exercises WHERE status = 'published' AND exercise_type = 'strength' ORDER BY id LIMIT 1`,
    ).first<{ id: string }>();
    const requests = fakeGemini(() =>
      Response.json({
        candidates: [
          { content: { role: 'model', parts: [{ text: JSON.stringify(draft(ex!.id)) }] } },
        ],
      }),
    );
    const r = await call('/ai/plans/workout', { token: u.accessToken, body: { daysPerWeek: 2 } });
    expect(r.status).toBe(200);
    expect(r.json.dropped).toEqual(['made_up_exercise']);
    expect(r.json.draft.days[0].exercises.map((e: { exerciseId: string }) => e.exerciseId)).toEqual(
      [ex!.id],
    );
    expect(typeof r.json.exerciseNames[ex!.id]).toBe('string');
    const sent = JSON.stringify(requests[0]!.body);
    expect(sent).toContain(ex!.id);
    expect(sent).toContain('responseSchema');

    const saved = await call('/ai/programs', {
      token: u.accessToken,
      body: { draft: r.json.draft },
    });
    expect(saved.status).toBe(201);
    expect(saved.json).toMatchObject({ name: 'Сплит на 2 дня', daysPerWeek: 2, owner: 'user' });
    expect(saved.json.days[1].exercises[0]).toMatchObject({
      workingSets: 2,
      repMin: 10,
      notes: 'Медленно',
    });
    const bad = await call('/ai/programs', {
      token: u.accessToken,
      body: { draft: draft('made_up_exercise') },
    });
    expect(bad.status).toBe(400);

    const other = await registered();
    expect((await call('/ai/programs', { token: other.accessToken })).json.items).toEqual([]);
    expect(
      (await call(`/ai/programs/${saved.json.id}`, { token: other.accessToken, method: 'DELETE' }))
        .status,
    ).toBe(404);
    expect(
      (await call(`/ai/programs/${saved.json.id}`, { token: u.accessToken, method: 'DELETE' }))
        .status,
    ).toBe(204);
    expect((await call('/ai/programs', { token: u.accessToken })).json.items).toEqual([]);
  });

  it('builds a meal plan, recomputes totals and rejects menus with the user’s allergens', async () => {
    const u = await readyUser();
    const ts = new Date().toISOString();
    await DB.batch([
      DB.prepare(
        `INSERT INTO user_goals (id, user_id, goal_type, calories, protein_g, fat_g, carbs_g, water_ml, is_active, started_at, created_at, updated_at)
         VALUES (?, ?, 'maintenance', 2000, 150, 70, 195, 2500, 1, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), u.user.id, ts, ts, ts),
      DB.prepare(`UPDATE profiles SET allergies_json = '["арахис"]' WHERE user_id = ?`).bind(
        u.user.id,
      ),
    ]);
    const meal = (name: string, calories: number, proteinG: number, ingredient = 'Гречка') => ({
      meal: 'lunch',
      name,
      ingredients: [{ name: ingredient, grams: 100 }],
      calories,
      proteinG,
      fatG: 20,
      carbsG: 60,
      substitutions: [],
    });
    let plan = {
      days: [{ day: 1, meals: [meal('Обед', 1000, 70), meal('Ужин', 1300, 60)] }],
      allergenWarnings: [],
      notes: null,
    };
    fakeGemini(() =>
      Response.json({
        candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(plan) }] } }],
      }),
    );
    const r = await call('/ai/plans/meal', { token: u.accessToken, body: { days: 1 } });
    expect(r.status).toBe(200);
    expect(r.json.dayTotals[0]).toMatchObject({
      day: 1,
      calories: 2300,
      proteinG: 130,
      calorieDeviation: 0.15,
    });
    expect(r.json.warnings).toEqual([
      'День 1: калорийность отличается от нормы на 15%',
      'День 1: белка меньше 90% нормы',
    ]);
    expect(r.json.shoppingList).toEqual([{ name: 'Гречка', grams: 200 }]);

    plan = { ...plan, days: [{ day: 1, meals: [meal('Салат', 500, 30, 'Арахисовая паста')] }] };
    const allergic = await call('/ai/plans/meal', { token: u.accessToken, body: { days: 1 } });
    expect(allergic.status).toBe(503);
    expect(allergic.json.error.message).toContain('арахис');
  });
});

describe('voice commands', () => {
  const cmd = (over: Record<string, unknown> = {}) => ({
    command: 'log_set',
    transcript: 'жим 80 на 8',
    exercise: 'Жим штанги лёжа',
    weightKg: 80,
    reps: 8,
    restSec: null,
    waterMl: null,
    food: null,
    amountG: null,
    needsClarification: false,
    clarificationQuestion: null,
    needsConfirmation: false,
    ...over,
  });
  async function voice(token: string, body: BodyInit, type = 'audio/aac', screen?: unknown) {
    const worker = (exports as unknown as { default: Fetcher }).default;
    const res = await worker.fetch(
      new Request(`${API}/ai/voice`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': type,
          'CF-Connecting-IP': '203.0.113.201',
          ...(screen ? { 'X-Voice-Screen': encodeURIComponent(JSON.stringify(screen)) } : {}),
        },
        body,
      }),
    );
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }
  const audio = new Uint8Array(4096).fill(3);

  it('parses audio into a command that always needs confirmation for writes', async () => {
    const u = await readyUser();
    let n = 0;
    const requests = fakeGemini(() =>
      Response.json({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: JSON.stringify(n++ === 0 ? cmd() : cmd({ reps: null })) }],
            },
          },
        ],
      }),
    );
    const r = await voice(u.accessToken, audio, 'audio/aac', { screen: 'workout', current: 'Жим' });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({
      command: 'log_set',
      weightKg: 80,
      reps: 8,
      needsConfirmation: true,
      needsClarification: false,
    });
    const parts = (
      requests[0]!.body as { contents: { parts: Record<string, { mimeType?: string }>[] }[] }
    ).contents[0]!.parts;
    expect(parts[0]!.inlineData).toMatchObject({ mimeType: 'audio/aac' });
    expect(JSON.stringify(parts[1])).toContain('workout');

    const missing = await voice(u.accessToken, audio);
    expect(missing.json).toMatchObject({ needsClarification: true });
    expect(typeof missing.json.clarificationQuestion).toBe('string');
  });

  it('rejects unsupported or empty recordings without calling the model', async () => {
    const u = await readyUser();
    const requests = fakeGemini(() => new Response('{}'));
    expect((await voice(u.accessToken, audio, 'video/mp4')).status).toBe(400);
    expect((await voice(u.accessToken, new Uint8Array(10))).status).toBe(400);
    expect(requests).toHaveLength(0);
  });
});

describe('video technique analysis', () => {
  const technique = (over: Record<string, unknown> = {}) => ({
    exercise: 'Приседания со штангой',
    matches_selected: true,
    video_quality: { rating: 'good', issues: [] },
    observations: ['Глубина приседа — бедро ниже параллели'],
    possible_errors: [
      {
        title: 'Колени заваливаются внутрь',
        description: 'На подъёме колени смещаются внутрь',
        timestamp: '0:04',
        severity: 'moderate',
      },
    ],
    recommendations: ['Следи, чтобы колени шли по линии носков'],
    limitations: ['Съёмка только сбоку'],
    confidence: 'medium',
    reshoot_needed: false,
    reshoot_tips: [],
    ...over,
  });

  /** Files API + generateContent: состояние файла и ответ модели задаёт тест. */
  function fakeFiles(opts: { states: string[]; answer: () => unknown }) {
    const calls: { method: string; url: string; body: unknown }[] = [];
    let polls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = init?.method ?? 'GET';
      if (!url.includes('generativelanguage.googleapis.com')) throw new Error(`unexpected ${url}`);
      const body =
        init?.body instanceof Uint8Array
          ? init.body.byteLength
          : init?.body
            ? String(init.body)
            : null;
      calls.push({ method, url, body });
      if (url.endsWith('/upload/v1beta/files'))
        return new Response('{}', {
          headers: {
            'x-goog-upload-url': 'https://generativelanguage.googleapis.com/upload/session-1',
          },
        });
      if (url.endsWith('/upload/session-1'))
        return Response.json({
          file: {
            name: 'files/abc',
            uri: 'https://g/files/abc',
            mimeType: 'video/mp4',
            state: 'PROCESSING',
          },
        });
      if (url.endsWith('/v1beta/files/abc') && method === 'GET') {
        const state = opts.states[Math.min(polls++, opts.states.length - 1)];
        return Response.json({
          name: 'files/abc',
          uri: 'https://g/files/abc',
          mimeType: 'video/mp4',
          state,
        });
      }
      if (url.endsWith('/v1beta/files/abc') && method === 'DELETE') return new Response('{}');
      if (url.includes(':generateContent'))
        return Response.json({
          candidates: [
            { content: { role: 'model', parts: [{ text: JSON.stringify(opts.answer()) }] } },
          ],
          usageMetadata: { promptTokenCount: 5000, candidatesTokenCount: 400 },
        });
      throw new Error(`unexpected ${method} ${url}`);
    });
    return calls;
  }

  async function upload(token: string, body: BodyInit, type = 'video/mp4', query = '') {
    const worker = (exports as unknown as { default: Fetcher }).default;
    const res = await worker.fetch(
      new Request(`${API}/ai/video/analyze${query}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': type,
          'CF-Connecting-IP': '203.0.113.202',
        },
        body,
      }),
    );
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }
  const video = new Uint8Array(50_000).fill(7);

  it('uploads the video, waits for processing, analyzes once and deletes the file', async () => {
    const u = await readyUser();
    const ex = await DB.prepare('SELECT id, name_ru FROM exercises LIMIT 1').first<{
      id: string;
      name_ru: string;
    }>();
    const calls = fakeFiles({ states: ['PROCESSING', 'ACTIVE'], answer: () => technique() });
    const created = await upload(u.accessToken, video, 'video/mp4', `?exerciseId=${ex!.id}`);
    expect(created.status).toBe(202);
    expect(created.json).toMatchObject({ status: 'queued', stage: 'processing' });
    expect(calls.find((x) => x.url.endsWith('session-1'))?.body).toBe(50_000);
    const id = created.json.id as string;

    const first = await call(`/ai/jobs/${id}`, { token: u.accessToken });
    expect(first.json).toMatchObject({ status: 'queued', stage: 'processing' });
    const done = await call(`/ai/jobs/${id}`, { token: u.accessToken });
    expect(done.json).toMatchObject({
      status: 'succeeded',
      params: { exerciseId: ex!.id, exerciseName: ex!.name_ru },
      result: { confidence: 'medium', reshootNeeded: false, matchesSelected: true },
    });
    const gen = calls.find((x) => x.url.includes(':generateContent'))!;
    expect(String(gen.body)).toContain('"fileUri":"https://g/files/abc"');
    expect(String(gen.body)).toContain(ex!.name_ru);
    expect(calls.filter((x) => x.method === 'DELETE')).toHaveLength(1);

    // Повторный опрос не запускает анализ заново.
    const again = await call(`/ai/jobs/${id}`, { token: u.accessToken });
    expect(again.json.status).toBe('succeeded');
    expect(calls.filter((x) => x.url.includes(':generateContent'))).toHaveLength(1);
    const usage = await DB.prepare(
      "SELECT status FROM ai_usage WHERE user_id = ? AND feature = 'video_technique'",
    )
      .bind(u.user.id)
      .all<{ status: string }>();
    expect(usage.results.map((r) => r.status)).toEqual(['committed']);
    const list = await call('/ai/jobs', { token: u.accessToken });
    expect((list.json.items as unknown[]).length).toBe(1);
  });

  it('turns a poor video into a reshoot request instead of an invented analysis', async () => {
    const u = await readyUser();
    fakeFiles({
      states: ['ACTIVE'],
      answer: () => technique({ video_quality: { rating: 'poor', issues: ['Тело не в кадре'] } }),
    });
    const created = await upload(u.accessToken, video);
    const done = await call(`/ai/jobs/${created.json.id as string}`, { token: u.accessToken });
    expect(done.json.result).toMatchObject({
      reshootNeeded: true,
      confidence: 'insufficient',
      observations: [],
      possibleErrors: [],
      recommendations: [],
    });
    expect((done.json.result as { reshootTips: string[] }).reshootTips.length).toBeGreaterThan(0);
  });

  it('cancels a queued job, releases the limit and deletes the video', async () => {
    const u = await readyUser();
    const calls = fakeFiles({ states: ['PROCESSING'], answer: () => technique() });
    const created = await upload(u.accessToken, video);
    const worker = (exports as unknown as { default: Fetcher }).default;
    const res = await worker.fetch(
      new Request(`${API}/ai/jobs/${created.json.id as string}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${u.accessToken}` },
      }),
    );
    expect(((await res.json()) as { status: string }).status).toBe('cancelled');
    expect(calls.filter((x) => x.method === 'DELETE')).toHaveLength(1);
    const usage = await DB.prepare(
      "SELECT status FROM ai_usage WHERE user_id = ? AND feature = 'video_technique'",
    )
      .bind(u.user.id)
      .first<{ status: string }>();
    expect(usage?.status).toBe('released');
    // Чужую задачу не видно.
    const other = await readyUser();
    const foreign = await call(`/ai/jobs/${created.json.id as string}`, {
      token: other.accessToken,
    });
    expect(foreign.status).toBe(404);
  });

  it('rejects unsupported formats and unknown exercises before uploading', async () => {
    const u = await readyUser();
    const calls = fakeFiles({ states: ['ACTIVE'], answer: () => technique() });
    expect((await upload(u.accessToken, video, 'image/jpeg')).status).toBe(400);
    expect((await upload(u.accessToken, video, 'video/mp4', '?exerciseId=nope')).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe('smart fridge', () => {
  const recipe = (name: string, ingredient: string, over: Record<string, unknown> = {}) => ({
    meal: 'dinner',
    name,
    ingredients: [{ name: ingredient, grams: 150 }],
    missingIngredients: [],
    steps: ['Обжарить 10 минут'],
    timeMin: 15,
    calories: 500,
    proteinG: 40,
    fatG: 20,
    carbsG: 40,
    ...over,
  });
  const answer = {
    products: [
      { name: 'Яйца', quantity: '6 шт.', confidence: 'high', needsConfirmation: false },
      { name: 'Сыр', quantity: null, confidence: 'low', needsConfirmation: false },
    ],
    recipes: [
      recipe('Омлет с сыром', 'Яйца'),
      recipe('Сатай', 'Арахисовый соус'),
      // Калории не сходятся с БЖУ (4·30+4·10+9·10 = 250) — сервер пересчитает.
      recipe('Творог', 'Творог', { calories: 600, proteinG: 30, fatG: 10, carbsG: 10 }),
    ],
    notes: null,
  };

  async function setup() {
    const u = await readyUser();
    const ts = new Date().toISOString();
    await DB.batch([
      DB.prepare(
        `INSERT INTO user_goals (id, user_id, goal_type, calories, protein_g, fat_g, carbs_g, water_ml, is_active, started_at, created_at, updated_at)
         VALUES (?, ?, 'maintenance', 2000, 150, 70, 195, 2500, 1, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), u.user.id, ts, ts, ts),
      DB.prepare(`UPDATE profiles SET allergies_json = '["арахис"]' WHERE user_id = ?`).bind(
        u.user.id,
      ),
    ]);
    return u;
  }

  it('recognizes products from a photo, flags unsure ones and drops allergen recipes', async () => {
    const u = await setup();
    const requests = fakeGemini(() =>
      Response.json({
        candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(answer) }] } }],
      }),
    );
    const worker = (exports as unknown as { default: Fetcher }).default;
    const res = await worker.fetch(
      new Request(`${API}/ai/fridge/photo`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${u.accessToken}`,
          'Content-Type': 'image/jpeg',
          'CF-Connecting-IP': '203.0.113.203',
        },
        body: new Uint8Array(5000).fill(1),
      }),
    );
    const json = (await res.json()) as Record<string, unknown>;
    expect(res.status).toBe(200);
    expect(json.products).toEqual([
      { name: 'Яйца', quantity: '6 шт.', confidence: 'high', needsConfirmation: false },
      { name: 'Сыр', quantity: null, confidence: 'low', needsConfirmation: true },
    ]);
    const recipes = json.recipes as { name: string; calories: number; fitsRemaining: boolean }[];
    expect(recipes.map((r) => r.name)).toEqual(['Омлет с сыром', 'Творог']);
    expect(recipes[1]!.calories).toBe(250);
    expect(recipes[0]!.fitsRemaining).toBe(true);
    expect(json.warnings).toEqual(['Рецепт «Сатай» убран: в нём аллерген «арахис»']);
    const parts = (requests[0]!.body as { contents: { parts: Record<string, unknown>[] }[] })
      .contents[0]!.parts;
    expect(parts[0]).toHaveProperty('inlineData');
  });

  it('keeps the confirmed product list as the user entered it', async () => {
    const u = await setup();
    const requests = fakeGemini(() =>
      Response.json({
        candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(answer) }] } }],
      }),
    );
    const r = await call('/ai/fridge/list', {
      token: u.accessToken,
      body: { products: ['Яйца', 'Помидоры'] },
    });
    expect(r.status).toBe(200);
    expect(r.json.products.map((p: { name: string }) => p.name)).toEqual(['Яйца', 'Помидоры']);
    expect(r.json.products.every((p: { needsConfirmation: boolean }) => !p.needsConfirmation)).toBe(
      true,
    );
    expect(JSON.stringify(requests[0]!.body)).toContain('Помидоры');
    expect(
      (await call('/ai/fridge/list', { token: u.accessToken, body: { products: [] } })).status,
    ).toBe(400);
  });
});

describe('progress analyzer', () => {
  it('aggregates the period on the server and caps the model’s conclusions', async () => {
    const u = await readyUser();
    const ts = new Date().toISOString();
    const today = new Date().toISOString().slice(0, 10);
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    const stmts = [
      DB.prepare(
        `INSERT INTO user_goals (id, user_id, goal_type, calories, protein_g, fat_g, carbs_g, water_ml, is_active, started_at, created_at, updated_at)
         VALUES (?, ?, 'fat_loss', 2000, 150, 70, 195, 2500, 1, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), u.user.id, ts, ts, ts),
    ];
    for (const [n, kg] of [
      [6, 80],
      [3, 79.5],
      [0, 79],
    ] as const) {
      const id = crypto.randomUUID();
      stmts.push(
        DB.prepare(
          `INSERT INTO body_measurements (id, user_id, local_date, measured_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind(id, u.user.id, day(n), `${day(n)}T08:00:00.000Z`, ts, ts),
        DB.prepare(
          `INSERT INTO body_measurement_values (id, measurement_id, metric, value, unit) VALUES (?, ?, 'weight', ?, 'kg')`,
        ).bind(crypto.randomUUID(), id, kg),
      );
    }
    await DB.batch(stmts);
    const report = {
      dataSufficiency: 'sufficient',
      summary: 'Вес снижается примерно на 1 кг в неделю.',
      trends: ['Снижение веса'],
      positives: ['Регулярные взвешивания'],
      concerns: [],
      suggestions: [{ text: 'Добавить тренировки', rationale: 'Их не было за неделю' }],
      calorieAdjustmentPct: -40,
    };
    const requests = fakeGemini(() =>
      Response.json({
        candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(report) }] } }],
      }),
    );
    const r = await call('/ai/progress/report', { token: u.accessToken, body: { periodDays: 7 } });
    expect(r.status).toBe(200);
    expect(r.json.data.weight).toEqual({
      measurements: 3,
      first: 80,
      last: 79,
      change: -1,
      perWeek: -1.17,
    });
    expect(r.json.data.training.workouts).toBe(0);
    expect(r.json.data.nutrition).toMatchObject({ daysLogged: 0, avgCalories: null });
    expect(r.json.data.recovery).toBeNull();
    expect(r.json.data.period).toMatchObject({ to: today, days: 7 });
    // Только вес — данных «limited»: модель не может это завысить, и корректировки нормы нет.
    expect(r.json.report.dataSufficiency).toBe('limited');
    expect(r.json.report.calorieAdjustmentPct).toBeNull();
    expect(r.json.suggestedCalories).toBeNull();
    expect(JSON.stringify(requests[0]!.body)).toContain('perWeek\\":-1.17');
    expect(
      (await call('/ai/progress/report', { token: u.accessToken, body: { periodDays: 5 } })).status,
    ).toBe(400);
  });
});
