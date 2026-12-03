import type { UserRole } from '@volt/types';

/** Bindings and variables of the API Worker (see wrangler.jsonc). */
export interface Env {
  DB: D1Database;
  CACHE: KVNamespace;
  /** Файлы в KV — используются, когда R2 не подключён (бесплатный план без карты). */
  MEDIA_KV: KVNamespace;
  /** Необязательно: R2-бакеты. Если заданы, файлы хранятся в R2 вместо KV. */
  MEDIA_PRIVATE?: R2Bucket;
  MEDIA_PUBLIC?: R2Bucket;

  APP_ENV: string;
  GOOGLE_CLIENT_IDS: string;
  CORS_ORIGINS: string;
  ACCESS_TOKEN_TTL_SEC: string;
  REFRESH_TOKEN_TTL_DAYS: string;
  /** Базовый адрес Open Food Facts (по умолчанию https://world.openfoodfacts.org). */
  /** Общий секрет ретранслятора (зеркала API), см. docs/RUSSIA_ACCESS.md. */
  RELAY_SECRET?: string;
  OFF_BASE_URL?: string;
  /** User-Agent для Open Food Facts: «Приложение/версия (контакт)» — требование их API. */
  OFF_USER_AGENT?: string;

  /** Secret (wrangler secret put AUTH_SECRET): HMAC key for access tokens. */
  AUTH_SECRET: string;
  /** Secret: ключ Gemini API. Без него ИИ-функции отвечают AI_UNAVAILABLE. */
  GEMINI_API_KEY?: string;
  /**
   * Необязательно: базовый URL Cloudflare AI Gateway для Gemini, например
   * https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/google-ai-studio. Без него — прямой вызов.
   */
  GEMINI_BASE_URL?: string;
  /** Модели по задачам (переопределяют значения по умолчанию). */
  GEMINI_MODEL_CHAT?: string;
  GEMINI_MODEL_VISION?: string;
}

export interface AuthUser {
  id: string;
  roles: UserRole[];
  isGuest: boolean;
  sessionId: string;
}

export interface AppVariables {
  requestId: string;
  user: AuthUser;
}

export interface AppEnv {
  Bindings: Env;
  Variables: AppVariables;
}
