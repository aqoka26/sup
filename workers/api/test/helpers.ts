import { exports } from 'cloudflare:workers';

// Тип exports генерируется `wrangler types`; здесь достаточно fetch-интерфейса основного Worker.
const worker = (exports as unknown as { default: Fetcher }).default;

export interface CallOptions {
  method?: string;
  body?: unknown;
  token?: string;
  ip?: string;
  headers?: Record<string, string>;
}

let ipCounter = 1;
/** Уникальный IP на вызов, чтобы лимиты по IP не влияли на независимые тесты. */
export const freshIp = () => `198.51.100.${ipCounter++ % 250}`;

export async function call(path: string, opts: CallOptions = {}) {
  const headers: Record<string, string> = {
    'CF-Connecting-IP': opts.ip ?? freshIp(),
    ...(opts.headers ?? {}),
  };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  const res = await worker.fetch(
    new Request(`https://api.test/api/v1${path}`, {
      method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : null,
    }),
  );
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- тестовый помощник: тело проверяется в тестах
  const json: any = text ? JSON.parse(text) : null;
  return { status: res.status, json, headers: res.headers };
}

export async function guest() {
  const r = await call('/auth/guest', { body: { deviceName: 'Test device', platform: 'android' } });
  if (r.status !== 201)
    throw new Error(`guest sign-in failed: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json as { accessToken: string; refreshToken: string; user: { id: string } };
}

let emailCounter = 1;
export async function registered(password = 'correct horse battery staple') {
  const email = `user${emailCounter++}-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const r = await call('/auth/email/register', { body: { email, password } });
  if (r.status !== 201) throw new Error(`register failed: ${r.status} ${JSON.stringify(r.json)}`);
  return {
    ...(r.json as { accessToken: string; refreshToken: string; user: { id: string } }),
    email,
    password,
  };
}

export const uuid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

export function change(
  entity: string,
  entityId: string,
  data: unknown,
  baseVersion = 0,
  op: 'upsert' | 'delete' = 'upsert',
  clientUpdatedAt = now(),
) {
  return { changeId: uuid(), entity, entityId, op, baseVersion, data, clientUpdatedAt };
}
