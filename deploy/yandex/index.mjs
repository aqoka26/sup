/* global process, URLSearchParams, Headers, Buffer, fetch, AbortSignal */
// Ретранслятор VOLT FIT AI на Yandex Cloud Functions (среда nodejs22).
// API Gateway передаёт сюда все запросы (/{proxy+}); функция пересылает их в API на Cloudflare,
// добавляя настоящий IP клиента и общий секрет. Переменные окружения функции:
//   UPSTREAM_URL — https://volt-fit-api.aqoka26.workers.dev
//   RELAY_SECRET — то же значение, что `wrangler secret put RELAY_SECRET`.

const HOP_BY_HOP = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'x-forwarded-for',
  'x-real-ip',
  'x-relay-client-ip',
  'x-relay-secret',
]);

const TEXT_TYPES = /^(application\/(json|problem\+json|javascript)|text\/)/i;

export const handler = async (event) => {
  const upstream = process.env.UPSTREAM_URL?.replace(/\/$/, '');
  const secret = process.env.RELAY_SECRET;
  if (!upstream || !secret) {
    return { statusCode: 500, body: '{"error":{"code":"RELAY_NOT_CONFIGURED"}}' };
  }

  const path = event.path ?? event.url ?? '/';
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(event.multiValueQueryStringParameters ?? {})) {
    for (const item of v ?? []) query.append(k, item);
  }
  if (![...query.keys()].length) {
    for (const [k, v] of Object.entries(event.queryStringParameters ?? {})) query.append(k, v);
  }
  const qs = query.toString();

  const headers = new Headers();
  for (const [k, v] of Object.entries(event.headers ?? {})) {
    if (!HOP_BY_HOP.has(k.toLowerCase()) && typeof v === 'string') headers.set(k, v);
  }
  const ip = event.requestContext?.identity?.sourceIp;
  if (ip) headers.set('X-Relay-Client-IP', ip);
  headers.set('X-Relay-Secret', secret);

  const method = event.httpMethod ?? 'GET';
  const hasBody = method !== 'GET' && method !== 'HEAD' && event.body;
  const body = hasBody
    ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8')
    : undefined;

  let res;
  try {
    res = await fetch(`${upstream}${path}${qs ? `?${qs}` : ''}`, {
      method,
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(110_000),
    });
  } catch {
    return {
      statusCode: 502,
      headers: { 'Content-Type': 'application/json' },
      body: '{"error":{"code":"UPSTREAM_UNAVAILABLE"}}',
    };
  }

  const outHeaders = {};
  res.headers.forEach((v, k) => {
    if (!HOP_BY_HOP.has(k) && k !== 'content-encoding') outHeaders[k] = v;
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const type = res.headers.get('content-type') ?? '';
  const isText = TEXT_TYPES.test(type);
  return {
    statusCode: res.status,
    headers: outHeaders,
    body: isText ? buf.toString('utf8') : buf.toString('base64'),
    isBase64Encoded: !isText,
  };
};
