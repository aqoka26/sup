import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv } from './env';
import { ApiError, errorBody } from './errors';
import { publicRoutes } from './routes/public';
import { adminRoutes } from './routes/admin';
import { aiRoutes } from './routes/ai';
import { authRoutes } from './routes/auth';
import { catalogRoutes } from './routes/catalog';
import { mediaRoutes } from './routes/media';
import { meRoutes } from './routes/me';
import { notificationRoutes } from './routes/notifications';
import { productRoutes } from './routes/products';

/**
 * Журнал ошибок 5xx для сводки админ-панели: маршрут как шаблон (без идентификаторов),
 * код и короткое сообщение. Тела запросов и данные пользователя не записываются.
 */
async function logError(
  db: D1Database,
  c: Context<AppEnv>,
  requestId: string,
  apiErr: ApiError,
  err: Error,
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO error_logs (id, request_id, method, route, status, code, message, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        requestId,
        c.req.method,
        c.req.routePath.slice(0, 200),
        apiErr.status,
        apiErr.code,
        (err instanceof ApiError ? err.message : err.name).slice(0, 200),
        new Date().toISOString(),
      )
      .run();
  } catch {
    // журнал ошибок не должен ломать ответ
  }
}

export function createApp() {
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    // CF-Ray уникален для запроса в Cloudflare; локально генерируем UUID.
    const requestId = c.req.header('CF-Ray') ?? crypto.randomUUID();
    c.set('requestId', requestId);
    c.header('X-Request-Id', requestId);
    await next();
  });
  app.use('*', secureHeaders());
  app.use(
    '/api/*',
    cors({
      origin: (origin, c) => {
        const allowed = String(c.env.CORS_ORIGINS ?? '')
          .split(',')
          .map((s: string) => s.trim())
          .filter(Boolean);
        return allowed.includes(origin) ? origin : null;
      },
      allowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      maxAge: 600,
    }),
  );

  const v1 = new Hono<AppEnv>()
    .get('/health', (c) => c.json({ status: 'ok', env: c.env.APP_ENV }))
    .route('/auth', authRoutes)
    .route('/catalog', catalogRoutes)
    .route('/products', productRoutes)
    .route('/media', mediaRoutes)
    .route('/notifications', notificationRoutes)
    .route('/ai', aiRoutes)
    .route('/admin', adminRoutes)
    .route('/public', publicRoutes)
    .route('/', meRoutes);

  app.route('/api/v1', v1);

  app.notFound((c) => c.json(errorBody(new ApiError('NOT_FOUND'), c.get('requestId')), 404));
  app.onError(async (err, c) => {
    const requestId = c.get('requestId') ?? crypto.randomUUID();
    const apiErr = err instanceof ApiError ? err : new ApiError('INTERNAL_ERROR');
    if (!(err instanceof ApiError))
      // Не передаём stack trace клиенту и не логируем тела запросов (могут содержать персональные данные).
      console.error(
        JSON.stringify({ level: 'error', requestId, name: err.name, message: err.message }),
      );
    if (apiErr.status >= 500) await logError(c.env.DB, c, requestId, apiErr, err);
    return c.json(errorBody(apiErr, requestId), apiErr.status);
  });

  return app;
}

export type App = ReturnType<typeof createApp>;
