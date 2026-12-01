import { BUILTIN_PROMPTS, PROMPT_KEYS, type PromptKey } from '@volt/prompts';
import { Hono } from 'hono';
import { z } from 'zod';
import { FALLBACK_LIMITS } from '../../ai/budget';
import { DEFAULT_MODELS, GeminiClient, GeminiError } from '../../ai/gemini';
import { invalidatePrompts } from '../../ai/prompt-store';
import type { AppEnv } from '../../env';
import { ApiError } from '../../errors';
import { audit, requireMfa, requireMinRole } from '../../middleware/admin';
import { byUser, rateLimit } from '../../middleware/rate-limit';
import { parseJson, parseQuery } from '../../validation/validate';

const TASKS = ['chat', 'vision', 'video', 'structured', 'complex'] as const;
const keyParam = (k: string): PromptKey => {
  if (!(PROMPT_KEYS as string[]).includes(k)) throw new ApiError('NOT_FOUND');
  return k as PromptKey;
};

async function setConfig(db: D1Database, key: string, value: unknown, userId: string) {
  await db
    .prepare(
      `INSERT INTO app_configurations (key, value_json, updated_by, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value_json = excluded.value_json, updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
    )
    .bind(key, JSON.stringify(value), userId, new Date().toISOString())
    .run();
}

async function getConfig<T>(db: D1Database, key: string): Promise<T | null> {
  const r = await db
    .prepare('SELECT value_json FROM app_configurations WHERE key = ?')
    .bind(key)
    .first<{ value_json: string }>();
  return r ? (JSON.parse(r.value_json) as T) : null;
}

/** Настройки ИИ: модели, версии промптов с откатом, лимиты, аварийный выключатель, статистика. */
export const adminAiRoutes = new Hono<AppEnv>()
  .use('*', requireMfa, requireMinRole('admin'))
  .get('/settings', async (c) => {
    const db = c.env.DB;
    const [models, defaults, killSwitch, globalBudget] = await Promise.all([
      db.prepare('SELECT * FROM ai_model_configs ORDER BY task').all(),
      getConfig<Record<string, number>>(db, 'ai.default_limits'),
      getConfig<boolean>(db, 'ai.kill_switch'),
      getConfig<number>(db, 'ai.global_daily_budget_micros'),
    ]);
    return c.json({
      models: models.results,
      envOverrides: {
        chat: c.env.GEMINI_MODEL_CHAT || null,
        vision: c.env.GEMINI_MODEL_VISION || null,
      },
      builtinModel: DEFAULT_MODELS.chat,
      limits: { ...FALLBACK_LIMITS, ...(defaults ?? {}) },
      fallbackLimits: FALLBACK_LIMITS,
      killSwitch: killSwitch === true,
      globalDailyBudgetMicros: globalBudget ?? 0,
    });
  })
  .put('/models/:task', async (c) => {
    const task = z.enum(TASKS).parse(c.req.param('task'));
    const body = await parseJson(
      c,
      z.object({
        modelId: z
          .string()
          .trim()
          .regex(/^[a-z0-9.-]{3,80}$/),
        inputPriceMicros: z.number().int().min(0).max(1e9),
        outputPriceMicros: z.number().int().min(0).max(1e9),
        enabled: z.boolean(),
      }),
    );
    await c.env.DB.prepare(
      `INSERT INTO ai_model_configs (id, task, model_id, input_price_micros, output_price_micros, enabled, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (task) DO UPDATE SET model_id = excluded.model_id, input_price_micros = excluded.input_price_micros,
         output_price_micros = excluded.output_price_micros, enabled = excluded.enabled,
         updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
      .bind(
        crypto.randomUUID(),
        task,
        body.modelId,
        body.inputPriceMicros,
        body.outputPriceMicros,
        body.enabled ? 1 : 0,
        c.get('user').id,
        new Date().toISOString(),
      )
      .run();
    await audit(c, 'ai.model', { type: 'ai_model', id: task }, body);
    return c.json({ task, ...body });
  })
  .put('/limits', async (c) => {
    const body = await parseJson(
      c,
      z
        .object({
          dailyRequests: z.number().int().min(0).max(10_000),
          dailyPhotoAnalyses: z.number().int().min(0).max(1000),
          dailyVideoAnalyses: z.number().int().min(0).max(100),
          dailyBudgetMicros: z.number().int().min(0).max(100_000_000),
          monthlyBudgetMicros: z.number().int().min(0).max(1_000_000_000),
          maxConcurrentJobs: z.number().int().min(1).max(10),
        })
        .strict(),
    );
    await setConfig(c.env.DB, 'ai.default_limits', body, c.get('user').id);
    await audit(c, 'ai.limits', { type: 'config', id: 'ai.default_limits' }, body);
    return c.json(body);
  })
  .put('/kill-switch', async (c) => {
    const { enabled } = await parseJson(c, z.object({ enabled: z.boolean() }));
    await setConfig(c.env.DB, 'ai.kill_switch', enabled, c.get('user').id);
    await audit(c, enabled ? 'ai.kill_switch_on' : 'ai.kill_switch_off', {
      type: 'config',
      id: 'ai.kill_switch',
    });
    return c.json({ killSwitch: enabled });
  })
  .put('/global-budget', async (c) => {
    const { dailyMicros } = await parseJson(
      c,
      z.object({ dailyMicros: z.number().int().min(0).max(1e10) }),
    );
    await setConfig(c.env.DB, 'ai.global_daily_budget_micros', dailyMicros, c.get('user').id);
    await audit(
      c,
      'ai.global_budget',
      { type: 'config', id: 'ai.global_daily_budget_micros' },
      { dailyMicros },
    );
    return c.json({ globalDailyBudgetMicros: dailyMicros });
  })
  /** Расход за период: по дням и по функциям (без данных конкретных пользователей). */
  .get('/usage', async (c) => {
    const { days } = parseQuery(
      c,
      z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }),
    );
    const from = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const spent = 'coalesce(actual_cost_micros, reserved_cost_micros)';
    const [byDay, byFeature, byModel] = await Promise.all([
      c.env.DB.prepare(
        `SELECT usage_date AS date, count(*) AS requests, coalesce(sum(input_tokens), 0) AS input_tokens,
           coalesce(sum(output_tokens), 0) AS output_tokens, coalesce(sum(${spent}), 0) AS cost_micros,
           count(DISTINCT user_id) AS users
         FROM ai_usage WHERE usage_date >= ? AND status <> 'released' GROUP BY usage_date ORDER BY usage_date`,
      )
        .bind(from)
        .all(),
      c.env.DB.prepare(
        `SELECT feature, count(*) AS requests, coalesce(sum(${spent}), 0) AS cost_micros
         FROM ai_usage WHERE usage_date >= ? AND status <> 'released' GROUP BY feature ORDER BY requests DESC`,
      )
        .bind(from)
        .all(),
      c.env.DB.prepare(
        `SELECT model, count(*) AS requests, coalesce(sum(input_tokens), 0) AS input_tokens,
           coalesce(sum(output_tokens), 0) AS output_tokens
         FROM ai_usage WHERE usage_date >= ? AND status <> 'released' GROUP BY model ORDER BY requests DESC`,
      )
        .bind(from)
        .all(),
    ]);
    return c.json({
      from,
      byDay: byDay.results,
      byFeature: byFeature.results,
      byModel: byModel.results,
    });
  })

  // ── Промпты ────────────────────────────────────────────────────────────────
  .get('/prompts', async (c) => {
    const { results } = await c.env.DB.prepare(
      `SELECT v.id, v.prompt_key, v.version, v.is_active, v.created_at, u.email AS created_by_email,
         length(v.content) AS length
       FROM ai_prompt_versions v LEFT JOIN users u ON u.id = v.created_by ORDER BY v.prompt_key, v.version DESC`,
    ).all<{ prompt_key: string; is_active: number } & Record<string, unknown>>();
    return c.json({
      items: PROMPT_KEYS.map((key) => {
        const versions = results.filter((r) => r.prompt_key === key);
        const active = versions.find((v) => v.is_active === 1);
        return {
          key,
          builtinLength: BUILTIN_PROMPTS[key].length,
          activeVersion: active ? active.version : null,
          versions,
        };
      }),
    });
  })
  .get('/prompts/:key', async (c) => {
    const key = keyParam(c.req.param('key'));
    const { results } = await c.env.DB.prepare(
      'SELECT id, version, content, is_active, created_at FROM ai_prompt_versions WHERE prompt_key = ? ORDER BY version DESC',
    )
      .bind(key)
      .all();
    return c.json({ key, builtin: BUILTIN_PROMPTS[key], versions: results });
  })
  /** Новая версия сохраняется неактивной: сначала её можно проверить, потом включить. */
  .post('/prompts/:key', async (c) => {
    const key = keyParam(c.req.param('key'));
    const { content } = await parseJson(
      c,
      z.object({ content: z.string().trim().min(50).max(30_000) }),
    );
    const id = crypto.randomUUID();
    const row = await c.env.DB.prepare(
      `INSERT INTO ai_prompt_versions (id, prompt_key, version, content, is_active, created_by, created_at)
       VALUES (?, ?, (SELECT coalesce(max(version), 0) + 1 FROM ai_prompt_versions WHERE prompt_key = ?), ?, 0, ?, ?)
       RETURNING version`,
    )
      .bind(id, key, key, content, c.get('user').id, new Date().toISOString())
      .first<{ version: number }>();
    await audit(c, 'ai.prompt_create', { type: 'prompt', id: key }, { version: row?.version });
    return c.json({ id, key, version: row?.version ?? null }, 201);
  })
  /** Включение версии или откат к встроенному промпту (version = null). */
  .post('/prompts/:key/activate', async (c) => {
    const key = keyParam(c.req.param('key'));
    const { version } = await parseJson(
      c,
      z.object({ version: z.number().int().min(1).nullable() }),
    );
    const db = c.env.DB;
    if (version !== null) {
      const exists = await db
        .prepare('SELECT 1 AS x FROM ai_prompt_versions WHERE prompt_key = ? AND version = ?')
        .bind(key, version)
        .first();
      if (!exists) throw new ApiError('NOT_FOUND');
    }
    await db.batch([
      db.prepare('UPDATE ai_prompt_versions SET is_active = 0 WHERE prompt_key = ?').bind(key),
      ...(version !== null
        ? [
            db
              .prepare(
                'UPDATE ai_prompt_versions SET is_active = 1 WHERE prompt_key = ? AND version = ?',
              )
              .bind(key, version),
          ]
        : []),
    ]);
    invalidatePrompts();
    await audit(c, 'ai.prompt_activate', { type: 'prompt', id: key }, { version });
    return c.json({ key, activeVersion: version });
  })
  /**
   * Пробный запуск промпта на тестовом сообщении (без данных пользователей).
   * Тратит токены, но не лимиты пользователей; ограничен по частоте.
   */
  .post('/prompts/:key/test', rateLimit('admin-prompt-test', 20, 3600, byUser), async (c) => {
    const key = keyParam(c.req.param('key'));
    const body = await parseJson(
      c,
      z.object({
        content: z.string().trim().min(50).max(30_000).optional(),
        input: z.string().trim().min(1).max(2000),
      }),
    );
    const client = GeminiClient.fromEnv(c.env);
    const model = c.env.GEMINI_MODEL_CHAT || DEFAULT_MODELS.chat;
    const t0 = Date.now();
    try {
      const res = await client.generate(
        model,
        {
          systemInstruction: body.content ?? BUILTIN_PROMPTS[key],
          contents: [{ role: 'user', parts: [{ text: body.input }] }],
          temperature: 0.4,
          maxOutputTokens: 2048,
        },
        AbortSignal.timeout(60_000),
      );
      const text = (res.candidates?.[0]?.content?.parts ?? [])
        .map((p) => ('text' in p && !p.thought ? p.text : ''))
        .join('');
      await audit(c, 'ai.prompt_test', { type: 'prompt', id: key });
      return c.json({
        model,
        ms: Date.now() - t0,
        text,
        finishReason: res.candidates?.[0]?.finishReason ?? null,
        usage: res.usageMetadata ?? null,
      });
    } catch (err) {
      if (err instanceof GeminiError)
        throw new ApiError('AI_UNAVAILABLE', `Gemini ответил ${err.status}`, {
          debug: err.detail.slice(0, 300),
        });
      throw err;
    }
  });
