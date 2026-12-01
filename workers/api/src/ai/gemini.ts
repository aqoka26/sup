import type { Env } from '../env';
import { ApiError } from '../errors';

/**
 * Клиент Gemini API (REST v1beta). Ключ хранится только в секрете Worker; приложение его не видит.
 * Если задан GEMINI_BASE_URL (Cloudflare AI Gateway), запросы идут через шлюз.
 */
export const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com';
export const DEFAULT_MODELS = {
  chat: 'gemini-flash-latest',
  vision: 'gemini-flash-latest',
} as const;
/** Запасные модели для чата, если основная перегружена (503 от Google). */
export const FALLBACK_CHAT_MODELS = ['gemini-flash-lite-latest'];

export type GeminiRole = 'user' | 'model';

/**
 * thoughtSignature приходит у частей ответа моделей с рассуждениями; при вызове инструментов
 * части ответа модели нужно вернуть в истории без изменений, вместе с подписью.
 */
interface PartMeta {
  thought?: boolean;
  thoughtSignature?: string;
}

export type GeminiPart = PartMeta &
  (
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
    | { fileData: { mimeType: string; fileUri: string } }
    | { functionCall: { name: string; args?: Record<string, unknown> } }
    | { functionResponse: { name: string; response: Record<string, unknown> } }
  );

export interface GeminiContent {
  role: GeminiRole;
  parts: GeminiPart[];
}

export interface FunctionDeclaration {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

export interface GenerateRequest {
  systemInstruction?: string;
  contents: GeminiContent[];
  tools?: FunctionDeclaration[];
  /** JSON-схема ответа (Structured Output). */
  responseSchema?: Record<string, unknown>;
  temperature?: number;
  maxOutputTokens?: number;
  thinkingLevel?: 'minimal' | 'low' | 'medium' | 'high';
}

export interface UsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
}

export interface GenerateChunk {
  candidates?: {
    content?: { role?: string; parts?: GeminiPart[] };
    finishReason?: string;
  }[];
  usageMetadata?: UsageMetadata;
  promptFeedback?: { blockReason?: string };
}

/** Временный файл в Gemini Files API (хранится у Google до 48 ч; удаляем сразу после анализа). */
export interface GeminiFile {
  name: string;
  uri: string;
  mimeType: string;
  state: 'PROCESSING' | 'ACTIVE' | 'FAILED' | 'STATE_UNSPECIFIED';
}

type Fetch = typeof fetch;

export const RETRY_DELAYS_MS = [1000, 3000];
const RETRYABLE_STATUS = new Set([429, 500, 503]);
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });

export class GeminiClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string = DEFAULT_BASE_URL,
    private readonly fetchFn: Fetch = (i, init) => fetch(i, init),
  ) {}

  static fromEnv(env: Env, fetchFn?: Fetch): GeminiClient {
    if (!env.GEMINI_API_KEY) throw new ApiError('AI_UNAVAILABLE');
    return new GeminiClient(env.GEMINI_API_KEY, env.GEMINI_BASE_URL || DEFAULT_BASE_URL, fetchFn);
  }

  private body(req: GenerateRequest): string {
    return JSON.stringify({
      ...(req.systemInstruction
        ? { systemInstruction: { parts: [{ text: req.systemInstruction }] } }
        : {}),
      contents: req.contents,
      ...(req.tools?.length ? { tools: [{ functionDeclarations: req.tools }] } : {}),
      generationConfig: {
        temperature: req.temperature ?? 0.6,
        maxOutputTokens: req.maxOutputTokens ?? 8192,
        // Короткие рассуждения: иначе модель тратит лимит токенов и время на «мысли» вместо ответа.
        thinkingConfig: { thinkingLevel: req.thinkingLevel ?? 'low' },
        ...(req.responseSchema
          ? { responseMimeType: 'application/json', responseSchema: req.responseSchema }
          : {}),
      },
    });
  }

  /**
   * Запрос с повторами при перегрузке Google (429/500/503): до трёх попыток с паузой 1 и 3 с.
   * Повтор безопасен — ответ ещё не начал передаваться клиенту.
   */
  private async call(model: string, method: string, body: string, signal?: AbortSignal) {
    const url = `${this.baseUrl}/v1beta/models/${encodeURIComponent(model)}:${method}`;
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
        body,
        signal,
      });
      if (res.ok) return res;
      const text = await res.text().catch(() => '');
      if (
        attempt < RETRY_DELAYS_MS.length &&
        RETRYABLE_STATUS.has(res.status) &&
        !signal?.aborted
      ) {
        await sleep(RETRY_DELAYS_MS[attempt]!, signal);
        continue;
      }
      throw new GeminiError(res.status, text.slice(0, 500));
    }
  }

  /**
   * Загрузка файла (видео) в Files API: сначала сессия загрузки, затем байты одним запросом.
   * Видео после загрузки обрабатывается у Google несколько секунд (state = PROCESSING).
   */
  async uploadFile(
    bytes: Uint8Array<ArrayBuffer>,
    mimeType: string,
    displayName: string,
    signal?: AbortSignal,
  ): Promise<GeminiFile> {
    const start = await this.fetchFn(`${this.baseUrl}/upload/v1beta/files`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': this.apiKey,
        'X-Goog-Upload-Protocol': 'resumable',
        'X-Goog-Upload-Command': 'start',
        'X-Goog-Upload-Header-Content-Length': String(bytes.byteLength),
        'X-Goog-Upload-Header-Content-Type': mimeType,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ file: { display_name: displayName } }),
      signal,
    });
    const uploadUrl = start.headers.get('x-goog-upload-url');
    if (!start.ok || !uploadUrl)
      throw new GeminiError(start.status, (await start.text().catch(() => '')).slice(0, 500));
    const res = await this.fetchFn(uploadUrl, {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
      },
      body: bytes,
      signal,
    });
    if (!res.ok)
      throw new GeminiError(res.status, (await res.text().catch(() => '')).slice(0, 500));
    return ((await res.json()) as { file: GeminiFile }).file;
  }

  async getFile(name: string, signal?: AbortSignal): Promise<GeminiFile> {
    const res = await this.fetchFn(`${this.baseUrl}/v1beta/${name}`, {
      headers: { 'x-goog-api-key': this.apiKey },
      signal,
    });
    if (!res.ok)
      throw new GeminiError(res.status, (await res.text().catch(() => '')).slice(0, 500));
    return (await res.json()) as GeminiFile;
  }

  /** Удаление файла; ошибки игнорируются (Google и так удалит файл через 48 ч). */
  async deleteFile(name: string): Promise<void> {
    await this.fetchFn(`${this.baseUrl}/v1beta/${name}`, {
      method: 'DELETE',
      headers: { 'x-goog-api-key': this.apiKey },
    }).then(
      (r) => r.body?.cancel(),
      () => undefined,
    );
  }

  async generate(
    model: string,
    req: GenerateRequest,
    signal?: AbortSignal,
  ): Promise<GenerateChunk> {
    const res = await this.call(model, 'generateContent', this.body(req), signal);
    return (await res.json()) as GenerateChunk;
  }

  /** Потоковая генерация (SSE): отдаёт фрагменты по мере поступления. */
  async *stream(
    model: string,
    req: GenerateRequest,
    signal?: AbortSignal,
  ): AsyncGenerator<GenerateChunk> {
    const res = await this.call(model, 'streamGenerateContent?alt=sse', this.body(req), signal);
    if (!res.body) return;
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      // Google разделяет события через CRLF; нормализуем, иначе граница события не находится.
      if (value) buf += value.replace(/\r\n?/g, '\n');
      let idx: number;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const chunk = parseSseEvent(buf.slice(0, idx));
        buf = buf.slice(idx + 2);
        if (chunk) yield chunk;
      }
      if (done) {
        const tail = parseSseEvent(buf);
        if (tail) yield tail;
        break;
      }
    }
  }

  /** Проверка ключа: запрос описания модели (без генерации и расхода токенов). */
  async ping(model: string): Promise<boolean> {
    const res = await this.fetchFn(`${this.baseUrl}/v1beta/models/${encodeURIComponent(model)}`, {
      headers: { 'x-goog-api-key': this.apiKey },
    });
    return res.ok;
  }
}

export class GeminiError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
  ) {
    super(`Gemini HTTP ${status}`);
  }
}

/** Разбор одного SSE-события: склеивает строки data:, пустые события пропускает. */
export function parseSseEvent(event: string): GenerateChunk | null {
  const data = event
    .split('\n')
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trim())
    .join('');
  return data ? (JSON.parse(data) as GenerateChunk) : null;
}

export const textOf = (c: GenerateChunk): string =>
  (c.candidates?.[0]?.content?.parts ?? [])
    .map((p) => ('text' in p && !p.thought ? p.text : ''))
    .join('');
