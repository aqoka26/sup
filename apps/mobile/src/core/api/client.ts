import type { ApiErrorBody } from '@volt/types';

/** Ошибка, которую вернул API (тело `{ error: { code, message, request_id, retryable } }`). */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryable: boolean,
    readonly requestId: string | null,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/** Сеть недоступна, таймаут или сервер ответил не JSON. Запрос можно повторить. */
export class NetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkError';
  }
}

/** Сессия недействительна: нужно войти заново. */
export class SessionExpiredError extends Error {
  constructor() {
    super('SESSION_EXPIRED');
    this.name = 'SessionExpiredError';
  }
}

export interface AccessTokenSource {
  /** Действующий access-токен (при необходимости обновлённый) или null, если входа нет. */
  getAccessToken(): Promise<string | null>;
  /** Принудительное обновление после ответа 401. Возвращает новый токен или null. */
  forceRefresh(): Promise<string | null>;
}

export type AuthMode = 'none' | 'required' | 'optional';

export interface RequestOptions {
  body?: unknown;
  /** Двоичное тело (например, фото) вместо JSON. */
  rawBody?: { bytes: Uint8Array<ArrayBuffer>; contentType: string };
  query?: Record<string, string | number>;
  auth?: AuthMode;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Таймаут до получения ответа (по умолчанию из настроек клиента). ИИ-задачи длятся дольше. */
  timeoutMs?: number;
}

export interface ApiClientOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  /**
   * fetch с потоковым чтением тела (в приложении — expo/fetch). Нужен для ответов ИИ-тренера
   * по SSE; встроенный fetch React Native отдаёт тело только целиком.
   */
  streamFetch?: typeof fetch;
  timeoutMs?: number;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly streamFetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private tokens: AccessTokenSource | null = null;

  constructor(opts: ApiClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = opts.fetch ?? ((input, init) => fetch(input, init));
    this.streamFetchImpl = opts.streamFetch ?? this.fetchImpl;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
  }

  setTokenSource(tokens: AccessTokenSource | null): void {
    this.tokens = tokens;
  }

  get<T>(path: string, opts: Omit<RequestOptions, 'body'> = {}): Promise<T> {
    return this.request<T>('GET', path, opts);
  }

  post<T>(path: string, body?: unknown, opts: Omit<RequestOptions, 'body'> = {}): Promise<T> {
    return this.request<T>('POST', path, { ...opts, body });
  }

  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    return this.parse<T>(await this.authorized(method, path, opts));
  }

  /** Загрузка двоичного ответа (файл). Ошибки сервера разбираются как обычно. */
  async getBytes(
    path: string,
    opts: Omit<RequestOptions, 'body' | 'rawBody'> = {},
  ): Promise<Uint8Array<ArrayBuffer>> {
    const res = await this.authorized('GET', path, opts);
    if (!res.ok) return this.parse<never>(res);
    try {
      return new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      throw new NetworkError(err instanceof Error ? err.message : 'NETWORK_ERROR');
    }
  }

  /**
   * Потоковый ответ (text/event-stream). Таймаут действует до получения заголовков; дальше
   * чтение прерывается только через signal. Ошибка API (не 2xx) разбирается как обычно.
   */
  async stream(
    path: string,
    body: unknown,
    opts: Omit<RequestOptions, 'body'> = {},
  ): Promise<Response> {
    const res = await this.authorized('POST', path, { ...opts, body }, this.streamFetchImpl, {
      Accept: 'text/event-stream',
    });
    if (!res.ok) return this.parse<never>(res);
    return res;
  }

  private async authorized(
    method: string,
    path: string,
    opts: RequestOptions,
    fetchImpl: typeof fetch = this.fetchImpl,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const auth = opts.auth ?? 'required';
    let token: string | null = null;
    if (auth !== 'none') {
      token = (await this.tokens?.getAccessToken()) ?? null;
      if (!token && auth === 'required') throw new SessionExpiredError();
    }
    let res = await this.send(method, path, opts, token, fetchImpl, extraHeaders);
    if (res.status === 401 && token && this.tokens) {
      const fresh = await this.tokens.forceRefresh();
      if (!fresh) throw new SessionExpiredError();
      res = await this.send(method, path, opts, fresh, fetchImpl, extraHeaders);
    }
    return res;
  }

  private async send(
    method: string,
    path: string,
    opts: RequestOptions,
    token: string | null,
    fetchImpl: typeof fetch,
    extraHeaders: Record<string, string>,
  ): Promise<Response> {
    const query = opts.query
      ? '?' +
        Object.entries(opts.query)
          .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
          .join('&')
      : '';
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...extraHeaders,
      ...(opts.headers ?? {}),
    };
    if (opts.rawBody) headers['Content-Type'] = opts.rawBody.contentType;
    else if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? this.timeoutMs);
    const onAbort = () => controller.abort();
    opts.signal?.addEventListener('abort', onAbort);
    try {
      return await fetchImpl(`${this.baseUrl}${path}${query}`, {
        method,
        headers,
        body: opts.rawBody
          ? opts.rawBody.bytes
          : opts.body === undefined
            ? undefined
            : JSON.stringify(opts.body),
        signal: controller.signal,
      });
    } catch (err) {
      throw new NetworkError(err instanceof Error ? err.message : 'NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }

  private async parse<T>(res: Response): Promise<T> {
    // 204 — пустой ответ, 304 — данные не изменились (условный запрос с If-None-Match).
    if (res.status === 204 || res.status === 304) return undefined as T;
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      if (res.ok) throw new NetworkError(`BAD_RESPONSE_${res.status}`);
      throw new ApiRequestError(
        res.status,
        `HTTP_${res.status}`,
        'Ошибка сервера',
        res.status >= 500,
        null,
      );
    }
    if (res.ok) return body as T;
    const err = (body as Partial<ApiErrorBody>).error;
    throw new ApiRequestError(
      res.status,
      err?.code ?? `HTTP_${res.status}`,
      err?.message ?? 'Ошибка сервера',
      err?.retryable ?? res.status >= 500,
      err?.request_id ?? null,
    );
  }
}

/** Сообщение для пользователя по любой ошибке запроса. */
export function describeError(err: unknown): string {
  if (err instanceof ApiRequestError) return err.message;
  if (err instanceof NetworkError)
    return 'Нет соединения с сервером. Проверь интернет и попробуй ещё раз.';
  if (err instanceof SessionExpiredError) return 'Сессия истекла, войди снова.';
  return 'Что-то пошло не так. Попробуй ещё раз.';
}
