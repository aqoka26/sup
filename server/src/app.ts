import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { GoogleGenAI, type Content } from '@google/genai';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { buildSystemInstruction, VISION_USER_PROMPT, type UserContext } from './prompt.js';
import { FOOD_ESTIMATE_SCHEMA, parseFoodEstimate } from './vision.js';
import { lookupProduct } from './products.js';

export interface Config {
  geminiApiKey: string;
  geminiModel: string;
  geminiVisionModel: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  requireAuth: boolean;
  corsOrigin: string;
}

export function loadConfig(env = process.env): Config {
  const geminiApiKey = env.GEMINI_API_KEY ?? '';
  if (!geminiApiKey) throw new Error('GEMINI_API_KEY не задан (см. server/.env.example)');
  return {
    geminiApiKey,
    geminiModel: env.GEMINI_MODEL || 'gemini-flash-latest',
    geminiVisionModel: env.GEMINI_VISION_MODEL || env.GEMINI_MODEL || 'gemini-flash-latest',
    supabaseUrl: env.SUPABASE_URL || undefined,
    supabaseAnonKey: env.SUPABASE_ANON_KEY || undefined,
    requireAuth: env.REQUIRE_AUTH === 'true',
    corsOrigin: env.CORS_ORIGIN || '*',
  };
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

const MAX_HISTORY = 30;
const MAX_MESSAGE_CHARS = 4000;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

function toGeminiContents(messages: ChatMessage[]): Content[] {
  return messages
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_HISTORY)
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content.slice(0, MAX_MESSAGE_CHARS) }],
    }));
}

export function createApp(config: Config, genai = new GoogleGenAI({ apiKey: config.geminiApiKey })) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '10mb' }));

  const supabase: SupabaseClient | null =
    config.supabaseUrl && config.supabaseAnonKey
      ? createClient(config.supabaseUrl, config.supabaseAnonKey, { auth: { persistSession: false } })
      : null;

  /** Verifies the Supabase access token when REQUIRE_AUTH=true. */
  async function auth(req: Request, res: Response, next: NextFunction) {
    if (!config.requireAuth) return next();
    if (!supabase) return res.status(500).json({ error: 'REQUIRE_AUTH=true, но SUPABASE_URL/SUPABASE_ANON_KEY не заданы' });
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Нужна авторизация' });
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) return res.status(401).json({ error: 'Недействительный токен' });
    res.locals.userId = data.user.id;
    next();
  }

  const aiLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false });
  const productLimiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false });

  app.get('/health', (_req, res) => {
    res.json({ ok: true, model: config.geminiModel, auth: config.requireAuth });
  });

  /**
   * POST /api/chat  { messages: ChatMessage[], context: UserContext }
   * Streams the answer as Server-Sent Events: `data: {"text":"..."}` … `data: [DONE]`.
   */
  app.post('/api/chat', aiLimiter, auth, async (req, res) => {
    const { messages, context } = (req.body ?? {}) as { messages?: ChatMessage[]; context?: UserContext };
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'messages обязателен' });
    }
    const contents = toGeminiContents(messages);
    if (contents.length === 0 || contents[contents.length - 1].role !== 'user') {
      return res.status(400).json({ error: 'Последнее сообщение должно быть от пользователя' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const send = (payload: unknown) => res.write(`data: ${JSON.stringify(payload)}\n\n`);

    try {
      const stream = await genai.models.generateContentStream({
        model: config.geminiModel,
        contents,
        config: {
          systemInstruction: buildSystemInstruction(context ?? {}),
          temperature: 0.7,
          abortSignal: abort.signal,
        },
      });
      for await (const chunk of stream) {
        const text = chunk.text;
        if (text) send({ text });
      }
      res.write('data: [DONE]\n\n');
    } catch (err) {
      if (!abort.signal.aborted) {
        console.error('[chat]', err);
        send({ error: 'ИИ-тренер временно недоступен. Попробуй ещё раз.' });
      }
    } finally {
      res.end();
    }
  });

  /**
   * POST /api/vision/food  { imageBase64, mimeType?, hint?, context? }
   * Returns {name, portion_grams, calories, protein, fats, carbs, confidence}.
   */
  app.post('/api/vision/food', aiLimiter, auth, async (req, res) => {
    const { imageBase64, mimeType, hint, context } = (req.body ?? {}) as {
      imageBase64?: string;
      mimeType?: string;
      hint?: string;
      context?: UserContext;
    };
    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return res.status(400).json({ error: 'imageBase64 обязателен' });
    }
    const data = imageBase64.replace(/^data:[^;]+;base64,/, '');
    if ((data.length * 3) / 4 > MAX_IMAGE_BYTES) return res.status(413).json({ error: 'Фото слишком большое' });
    const mime = /^image\/(jpeg|png|webp|heic|heif)$/.test(mimeType ?? '') ? mimeType! : 'image/jpeg';

    try {
      const result = await genai.models.generateContent({
        model: config.geminiVisionModel,
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: mime, data } },
              { text: VISION_USER_PROMPT + (hint ? `\nПодсказка пользователя: ${String(hint).slice(0, 300)}` : '') },
            ],
          },
        ],
        config: {
          systemInstruction: buildSystemInstruction(context ?? {}),
          temperature: 0.2,
          responseMimeType: 'application/json',
          responseJsonSchema: FOOD_ESTIMATE_SCHEMA,
        },
      });
      res.json(parseFoodEstimate(result.text ?? ''));
    } catch (err) {
      console.error('[vision]', err);
      res.status(502).json({ error: 'Не удалось распознать фото' });
    }
  });

  /** GET /api/products/:barcode — Open Food Facts proxy with caching. */
  app.get('/api/products/:barcode', productLimiter, async (req, res) => {
    const barcode = String(req.params.barcode);
    if (!/^\d{8,14}$/.test(barcode)) return res.status(400).json({ error: 'Некорректный штрих-код' });
    try {
      const product = await lookupProduct(barcode);
      if (!product) return res.status(404).json({ error: 'Продукт не найден' });
      res.json(product);
    } catch (err) {
      console.error('[products]', err);
      res.status(502).json({ error: 'База продуктов недоступна' });
    }
  });

  return app;
}
