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
