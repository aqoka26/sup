import { Hono } from 'hono';
import { z } from 'zod';
import { normalizeBarcode } from '@volt/calculations';
import type { BarcodeLookupResult, FoodProduct } from '@volt/types';
import type { AppEnv, Env } from '../env';
import { ApiError } from '../errors';
import { requireAuth } from '../middleware/auth';
import { byUser, consumeRateLimit, rateLimit } from '../middleware/rate-limit';
import {
  findProductByGtin,
  getProduct,
  searchProducts,
  touchProductFetchedAt,
  upsertOffProduct,
} from '../repositories/products';
import { lookupOpenFoodFacts, type OffConfig } from '../services/open-food-facts';
import { parseQuery } from '../validation/validate';

/** Через сколько дней запись из Open Food Facts считается устаревшей и перезапрашивается. */
const OFF_REFRESH_DAYS = 30;
/** Сколько помнить, что товара нет в Open Food Facts (чтобы не упираться в их лимиты). */
const NOT_FOUND_TTL_SEC = 24 * 3600;
/** Общий лимит обращений Worker к OFF (у OFF — 100 запросов товара в минуту). */
const OFF_GLOBAL_PER_MIN = 80;

export function offConfig(env: Env): OffConfig {
  return {
    baseUrl: env.OFF_BASE_URL || 'https://world.openfoodfacts.org',
    userAgent: env.OFF_USER_AGENT || 'VoltFitAI/0.1',
    timeoutMs: 6000,
  };
}

const isStale = (p: FoodProduct, now: number) =>
  p.source === 'open_food_facts' &&
  (!p.fetchedAt || now - Date.parse(p.fetchedAt) > OFF_REFRESH_DAYS * 86400_000);

const searchQuery = z.object({
  q: z.string().trim().min(2).max(80),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const productRoutes = new Hono<AppEnv>()
  .use('*', requireAuth)
  /**
   * Поиск товара по штрихкоду: облачный каталог (D1) → Open Food Facts.
   * Найденный в OFF товар сохраняется в D1, чтобы следующие запросы не ходили во внешний API.
   */
  .get('/barcode/:code', rateLimit('barcode', 60, 60, byUser), async (c) => {
    const code = c.req.param('code');
    const hint = c.req.query('format') === 'upc_e' ? 'upc_e' : undefined;
    const barcode = /^\d{8,14}$/.test(code) ? normalizeBarcode(code, hint) : null;
    if (!barcode) throw new ApiError('INVALID_BARCODE');

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const existing = await findProductByGtin(c.env.DB, barcode.gtin14);
    if (existing && !isStale(existing, now)) {
      return c.json({ product: existing, stale: false } satisfies BarcodeLookupResult);
    }

    const missingKey = `off:missing:${barcode.gtin14}`;
    if (!existing && (await c.env.CACHE.get(missingKey))) throw new ApiError('PRODUCT_NOT_FOUND');

    const global = await consumeRateLimit(c.env.DB, 'off:global', OFF_GLOBAL_PER_MIN, 60);
    const result = global.allowed
      ? await lookupOpenFoodFacts(barcode.lookupCode, offConfig(c.env))
      : ({ kind: 'unavailable', reason: 'rate_limited' } as const);

    if (result.kind === 'found') {
      const id = await upsertOffProduct(c.env.DB, barcode.gtin14, result.product, nowIso);
      if (result.product.rejectedFields.length > 0) {
        console.warn(
          JSON.stringify({
            level: 'warn',
            event: 'off_rejected_fields',
            gtin14: barcode.gtin14,
            fields: result.product.rejectedFields,
          }),
        );
      }
      const product = await getProduct(c.env.DB, id);
      if (!product) throw new ApiError('INTERNAL_ERROR');
      return c.json({ product, stale: false } satisfies BarcodeLookupResult);
    }
    if (result.kind === 'not_found') {
      if (existing) {
        // Товар удалён из OFF, но у нас есть сохранённая копия — отдаём её.
        await touchProductFetchedAt(c.env.DB, existing.id, nowIso);
        return c.json({ product: existing, stale: false } satisfies BarcodeLookupResult);
      }
      await c.env.CACHE.put(missingKey, '1', { expirationTtl: NOT_FOUND_TTL_SEC });
      throw new ApiError('PRODUCT_NOT_FOUND');
    }
    // OFF недоступен (лимит, таймаут, сеть): устаревшая копия лучше, чем ничего.
    if (existing) return c.json({ product: existing, stale: true } satisfies BarcodeLookupResult);
    if (result.reason === 'rate_limited') c.header('Retry-After', '60');
    throw new ApiError('UPSTREAM_UNAVAILABLE', undefined, { reason: result.reason });
  })
  .get('/search', rateLimit('product-search', 120, 60, byUser), async (c) => {
    const { q, limit } = parseQuery(c, searchQuery);
    return c.json({ products: await searchProducts(c.env.DB, q, limit) });
  })
  .get('/:id', async (c) => {
    const product = await getProduct(c.env.DB, c.req.param('id'));
    if (!product) throw new ApiError('NOT_FOUND');
    return c.json({ product });
  });
