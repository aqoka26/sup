import type { UserRole } from '@volt/types';
import { ApiRequestError, type AccessTokenSource, type ApiClient } from '../api/client';

/** Ответ API на вход/обновление (SessionTokens в workers/api). */
export interface SessionTokensResponse {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  user: SessionUser;
}

export interface SessionUser {
  id: string;
  roles: UserRole[];
  isGuest: boolean;
  email: string | null;
  emailVerified: boolean;
}

export interface StoredSession {
  accessToken: string;
  /** Момент истечения access-токена, мс Unix. */
  accessTokenExpiresAt: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  user: SessionUser;
}

/** Защищённое хранилище (SecureStore в приложении). */
export interface SecureKeyValue {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface DeviceInfo {
  deviceName?: string;
  platform?: 'android' | 'ios' | 'web';
  /** Версия принятых условий и политики; сервер записывает согласие при входе и регистрации. */
  acceptedTerms?: string;
}

const STORAGE_KEY = 'volt.session.v1';
/** Обновляем access-токен заранее, чтобы он не истёк в пути. */
const REFRESH_SKEW_MS = 60_000;

export type SessionListener = (session: StoredSession | null) => void;

/**
 * Хранит токены в защищённом хранилище, обновляет access-токен (refresh-токен одноразовый,
 * поэтому обновление выполняется строго одним запросом) и сообщает о входе/выходе.
 */
export class SessionManager implements AccessTokenSource {
  private session: StoredSession | null = null;
  private refreshing: Promise<StoredSession | null> | null = null;
  private readonly listeners = new Set<SessionListener>();

  constructor(
    private readonly api: ApiClient,
    private readonly storage: SecureKeyValue,
    private readonly device: DeviceInfo = {},
    private readonly now: () => number = () => Date.now(),
  ) {
    api.setTokenSource(this);
  }

  get current(): StoredSession | null {
    return this.session;
  }

  subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Читает сохранённую сессию. Истёкший refresh-токен означает, что входа нет. */
  async load(): Promise<StoredSession | null> {
    const raw = await this.storage.get(STORAGE_KEY);
    let parsed: StoredSession | null = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw) as StoredSession;
      } catch {
        parsed = null;
      }
    }
    if (parsed && Date.parse(parsed.refreshTokenExpiresAt) <= this.now()) parsed = null;
    if (!parsed && raw) await this.storage.delete(STORAGE_KEY);
    this.session = parsed;
    return parsed;
  }

  async signInGuest(): Promise<StoredSession> {
    return this.accept(
      await this.api.post<SessionTokensResponse>('/auth/guest', this.device, { auth: 'none' }),
    );
  }

  /** Регистрация. Если сейчас вход гостевой, сервер переносит данные гостя в новый аккаунт. */
  async registerWithEmail(input: {
    email: string;
    password: string;
    displayName?: string;
  }): Promise<StoredSession> {
    const auth = this.session?.user.isGuest ? 'optional' : 'none';
    return this.accept(
      await this.api.post<SessionTokensResponse>(
        '/auth/email/register',
        { ...this.device, ...input },
        { auth },
      ),
    );
  }

  async loginWithEmail(input: { email: string; password: string }): Promise<StoredSession> {
    return this.accept(
      await this.api.post<SessionTokensResponse>(
        '/auth/email/login',
        { ...this.device, ...input },
        { auth: 'none' },
      ),
    );
  }

  /** Выход: сессия отзывается на сервере (если есть сеть) и всегда удаляется с устройства. */
  async signOut(): Promise<void> {
    if (this.session) {
      try {
        await this.api.post<void>('/auth/logout', undefined, { auth: 'required' });
      } catch {
        // Сервер недоступен — токены всё равно удаляются локально, refresh истечёт сам.
      }
    }
    await this.clear();
  }

  /** Сессия больше не действует (например, аккаунт удалён): только локальная очистка. */
  async clear(): Promise<void> {
    this.session = null;
    await this.storage.delete(STORAGE_KEY);
    this.emit();
  }

  async getAccessToken(): Promise<string | null> {
    const s = this.session;
    if (!s) return null;
    if (s.accessTokenExpiresAt - REFRESH_SKEW_MS > this.now()) return s.accessToken;
    return (await this.refresh())?.accessToken ?? null;
  }

  async forceRefresh(): Promise<string | null> {
    return (await this.refresh())?.accessToken ?? null;
  }

  private refresh(): Promise<StoredSession | null> {
    if (this.refreshing) return this.refreshing;
    const refreshToken = this.session?.refreshToken;
    if (!refreshToken) return Promise.resolve(null);
    this.refreshing = (async () => {
      try {
        const res = await this.api.post<SessionTokensResponse>(
          '/auth/refresh',
          { refreshToken },
          { auth: 'none' },
        );
        return await this.accept(res);
      } catch (err) {
        // 401 — refresh-токен отозван или уже использован: выходим. Сетевые ошибки — нет.
        if (err instanceof ApiRequestError && err.status === 401) {
          await this.clear();
          return null;
        }
        throw err;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  private async accept(res: SessionTokensResponse): Promise<StoredSession> {
    const session: StoredSession = {
      accessToken: res.accessToken,
      accessTokenExpiresAt: this.now() + res.accessTokenExpiresIn * 1000,
      refreshToken: res.refreshToken,
      refreshTokenExpiresAt: res.refreshTokenExpiresAt,
      user: res.user,
    };
    await this.storage.set(STORAGE_KEY, JSON.stringify(session));
    this.session = session;
    this.emit();
    return session;
  }

  private emit(): void {
    for (const l of this.listeners) l(this.session);
  }
}
