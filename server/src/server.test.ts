import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { buildSystemInstruction, SYSTEM_INSTRUCTION_TEMPLATE } from './prompt.js';
import { parseFoodEstimate } from './vision.js';
import { normalizeOffProduct } from './products.js';
import { createApp, type Config } from './app.js';

test('system instruction substitutes every placeholder', () => {
  const out = buildSystemInstruction({
    user_biometrics: { name: 'Иван', sex: 'male', age: 28, height_cm: 180, weight_kg: 82 },
    user_goal: 'Сушка',
    target_macros: { calories: 2200 },
    consumed_today: { remaining: { protein: 60 } },
    experience_level: 'intermediate, зал',
    injuries: 'плечо',
    body_stats: { bench_1rm: 100 },
  });
  assert.ok(!/\{\{\w+\}\}/.test(out));
  assert.ok(out.includes('"name":"Иван"'));
  assert.ok(out.includes('Сушка'));
  assert.ok(out.startsWith('Ты — встроенный персональный фитнес-тренер'));
});

test('missing context becomes "нет данных"', () => {
  const out = buildSystemInstruction({});
  assert.ok(out.includes('Травмы и ограничения: нет данных'));
  assert.ok(SYSTEM_INSTRUCTION_TEMPLATE.includes('{{injuries}}'));
});

test('parseFoodEstimate handles fenced json and normalizes numbers', () => {
  const r = parseFoodEstimate('```json\n{"name":"Гречка с курицей","portion_grams":"250","calories":410.26,"protein":"35,5","fats":9,"carbs":45,"confidence":"high/medium"}\n```');
  assert.equal(r.name, 'Гречка с курицей');
  assert.equal(r.portion_grams, 250);
  assert.equal(r.calories, 410.3);
  assert.equal(r.protein, 35.5);
  assert.equal(r.confidence, 'medium');
});

test('parseFoodEstimate throws without json', () => {
  assert.throws(() => parseFoodEstimate('не знаю'));
});

test('normalizeOffProduct converts kJ when kcal missing', () => {
  const p = normalizeOffProduct('4600000000000', {
    product_name: 'Творог 5%',
    brands: 'Простоквашино, Danone',
    nutriments: { energy_100g: 506, proteins_100g: 17, fat_100g: 5, carbohydrates_100g: 3 },
  });
  assert.ok(p);
  assert.equal(p!.per100g.calories, 121);
  assert.equal(p!.brand, 'Простоквашино');
});

test('chat endpoint streams SSE from the model', async () => {
  const config: Config = {
    geminiApiKey: 'test',
    geminiModel: 'm',
    geminiVisionModel: 'm',
    requireAuth: false,
    corsOrigin: '*',
  };
  let seenSystem = '';
  const fakeGenai = {
    models: {
      async generateContentStream(args: { config: { systemInstruction: string } }) {
        seenSystem = args.config.systemInstruction;
        return (async function* () {
          yield { text: 'Привет, ' };
          yield { text: '**чемпион**!' };
        })();
      },
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const server = createApp(config, fakeGenai as any).listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Привет' }], context: { user_goal: 'Масса' } }),
    });
    const body = await res.text();
    assert.equal(res.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    assert.ok(body.includes('data: {"text":"Привет, "}'));
    assert.ok(body.trim().endsWith('data: [DONE]'));
    assert.ok(seenSystem.includes('Текущая цель: Масса'));
  } finally {
    server.close();
  }
});
