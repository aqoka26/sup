import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv } from './env';
import { ApiError, errorBody } from './errors';
import { aiRoutes } from './routes/ai';
import { authRoutes } from './routes/auth';
import { catalogRoutes } from './routes/catalog';
import { mediaRoutes } from './routes/media';
import { meRoutes } from './routes/me';
import { notificationRoutes } from './routes/notifications';
import { productRoutes } from './routes/products';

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
    .route('/', meRoutes);

  app.route('/api/v1', v1);

  app.notFound((c) => c.json(errorBody(new ApiError('NOT_FOUND'), c.get('requestId')), 404));
  app.onError((err, c) => {
    const requestId = c.get('requestId') ?? crypto.randomUUID();
    if (err instanceof ApiError) return c.json(errorBody(err, requestId), err.status);
    // Не передаём stack trace клиенту и не логируем тела запросов (могут содержать персональные данные).
    console.error(
      JSON.stringify({ level: 'error', requestId, name: err.name, message: err.message }),
    );
    return c.json(errorBody(new ApiError('INTERNAL_ERROR'), requestId), 500);
  });

  return app;
}

export type App = ReturnType<typeof createApp>;
