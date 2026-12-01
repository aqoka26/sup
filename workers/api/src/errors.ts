import type { ContentfulStatusCode } from 'hono/utils/http-status';

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'TOKEN_EXPIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VERSION_CONFLICT'
  | 'EMAIL_TAKEN'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_BLOCKED'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'GOOGLE_NOT_CONFIGURED'
  | 'INVALID_BARCODE'
  | 'PRODUCT_NOT_FOUND'
  | 'UPSTREAM_UNAVAILABLE'
  | 'AI_UNAVAILABLE'
  | 'AI_LIMIT_REACHED'
  | 'AI_BLOCKED'
  | 'AI_CONSENT_REQUIRED'
  | 'MFA_REQUIRED'
  | 'MFA_INVALID'
  | 'INTERNAL_ERROR';

const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  VALIDATION_ERROR: 'Некорректные данные запроса',
  UNAUTHORIZED: 'Требуется авторизация',
  TOKEN_EXPIRED: 'Срок действия сессии истёк',
  FORBIDDEN: 'Недостаточно прав',
  NOT_FOUND: 'Ресурс не найден',
  CONFLICT: 'Конфликт данных',
  VERSION_CONFLICT: 'Данные были изменены на другом устройстве',
  EMAIL_TAKEN: 'Этот email уже используется',
  INVALID_CREDENTIALS: 'Неверный email или пароль',
  ACCOUNT_BLOCKED: 'Аккаунт заблокирован',
  RATE_LIMITED: 'Слишком много запросов, попробуй позже',
  PAYLOAD_TOO_LARGE: 'Слишком большой запрос',
  GOOGLE_NOT_CONFIGURED: 'Вход через Google не настроен на сервере',
  INVALID_BARCODE: 'Некорректный штрихкод: проверь цифры и контрольную сумму',
  PRODUCT_NOT_FOUND: 'Товар не найден в базе — его можно добавить вручную',
  UPSTREAM_UNAVAILABLE: 'Внешняя база продуктов временно недоступна',
  AI_UNAVAILABLE: 'ИИ-тренер временно недоступен',
  AI_LIMIT_REACHED: 'Дневной лимит запросов к ИИ исчерпан, он обновится завтра',
  AI_BLOCKED: 'Запрос отклонён фильтром безопасности модели',
  AI_CONSENT_REQUIRED: 'Нужно согласие на обработку данных ИИ',
  MFA_REQUIRED: 'Нужна двухфакторная проверка',
  MFA_INVALID: 'Неверный или уже использованный код',
  INTERNAL_ERROR: 'Внутренняя ошибка сервера',
};

const STATUS: Record<ErrorCode, ContentfulStatusCode> = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  TOKEN_EXPIRED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  ACCOUNT_BLOCKED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VERSION_CONFLICT: 409,
  EMAIL_TAKEN: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  GOOGLE_NOT_CONFIGURED: 503,
  INVALID_BARCODE: 400,
  PRODUCT_NOT_FOUND: 404,
  UPSTREAM_UNAVAILABLE: 503,
  AI_UNAVAILABLE: 503,
  AI_LIMIT_REACHED: 429,
  AI_BLOCKED: 422,
  AI_CONSENT_REQUIRED: 403,
  MFA_REQUIRED: 403,
  MFA_INVALID: 401,
  INTERNAL_ERROR: 500,
};

const RETRYABLE = new Set<ErrorCode>([
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'UPSTREAM_UNAVAILABLE',
  'AI_UNAVAILABLE',
]);

export class ApiError extends Error {
  readonly status: ContentfulStatusCode;
  constructor(
    readonly code: ErrorCode,
    message?: string,
    readonly details?: unknown,
  ) {
    super(message ?? DEFAULT_MESSAGES[code]);
    this.name = 'ApiError';
    this.status = STATUS[code];
  }
  get retryable(): boolean {
    return RETRYABLE.has(this.code);
  }
}

export function errorBody(err: ApiError, requestId: string) {
  return {
    error: {
      code: err.code,
      message: err.message,
      request_id: requestId,
      retryable: err.retryable,
      ...(err.details !== undefined ? { details: err.details } : {}),
    },
  };
}
