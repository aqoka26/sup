/**
 * Клиент API панели. Токены хранятся в sessionStorage (закрытие вкладки = выход), а не
 * в localStorage; refresh-токен ротируется сервером при каждом обновлении.
 */

export const API_URL: string =
  (import.meta.env.VITE_API_URL as string | undefined) ??
  'https://volt-fit-api.aqoka26.workers.dev/api/v1';

const KEY = 'volt-admin-session';

interface Tokens {
  accessToken: string;
  refreshToken: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function load(): Tokens | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Tokens) : null;
  } catch {
    return null;
  }
}

let tokens: Tokens | null = load();
const listeners = new Set<() => void>();

function save(t: Tokens | null) {
  tokens = t;
  try {
    if (t) sessionStorage.setItem(KEY, JSON.stringify(t));
    else sessionStorage.removeItem(KEY);
  } catch {
    // приватный режим: работаем в памяти
  }
  for (const l of listeners) l();
}

export const isSignedIn = () => tokens !== null;
export const onAuthChange = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

async function parse<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const body = (await res.json().catch(() => null)) as
    (T & { error?: { code: string; message: string } }) | null;
  if (!res.ok) {
    const e = body?.error;
    throw new ApiError(res.status, e?.code ?? 'HTTP_ERROR', e?.message ?? `Ошибка ${res.status}`);
  }
  return body as T;
}

let refreshing: Promise<boolean> | null = null;

async function refresh(): Promise<boolean> {
  if (!tokens) return false;
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: tokens?.refreshToken }),
      });
      if (!res.ok) {
        save(null);
        return false;
      }
      const t = (await res.json()) as Tokens;
      save({ accessToken: t.accessToken, refreshToken: t.refreshToken });
      return true;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const send = () =>
    fetch(`${API_URL}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(tokens ? { Authorization: `Bearer ${tokens.accessToken}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  let res = await send();
  if (res.status === 401 && tokens) {
    const code = (
      (await res
        .clone()
        .json()
        .catch(() => null)) as { error?: { code?: string } } | null
    )?.error?.code;
    if (code === 'TOKEN_EXPIRED' && (await refresh())) res = await send();
    else if (code !== 'MFA_INVALID') save(null);
  }
  return parse<T>(res);
}

export const get = <T>(path: string) => api<T>('GET', path);

/** Вход или регистрация. Новый аккаунт получает доступ к панели только после выдачи роли владельцем. */
export async function login(email: string, password: string, register = false): Promise<void> {
  const res = await fetch(`${API_URL}/auth/email/${register ? 'register' : 'login'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, platform: 'web', deviceName: 'Админ-панель' }),
  });
  const t = await parse<Tokens>(res);
  save({ accessToken: t.accessToken, refreshToken: t.refreshToken });
}

export async function logout(): Promise<void> {
  try {
    if (tokens) await api('POST', '/auth/logout', {});
  } finally {
    save(null);
  }
}

export const describe = (e: unknown) =>
  e instanceof ApiError ? e.message : e instanceof Error ? e.message : 'Ошибка';

/** Стоимость в долларах из микро-долларов. */
export const usd = (micros: number) => `$${(micros / 1e6).toFixed(micros < 10_000 ? 4 : 2)}`;
export const dt = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '—';
