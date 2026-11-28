import { classifyScannedCode, normalizeBarcode } from '@volt/calculations';
import type { BarcodeLookupResult } from '@volt/types';
import type { UserProductData } from '@volt/validation';
import { ApiRequestError, NetworkError, type ApiClient } from '../api/client';
import type { ActionContext } from '../data/actions';
import type { SqlExecutor } from '../db/types';
import {
  cacheProduct,
  findCachedProductByGtin,
  findUserProductByGtin,
  getFoodItem,
  type FoodItem,
} from './catalog';

export type BarcodeOutcome =
  | {
      kind: 'found';
      item: FoodItem;
      gtin14: string;
      from: 'local' | 'user' | 'server';
      stale: boolean;
    }
  /** Товара нет ни в одной базе: предложить создать свой продукт (с этим GTIN). */
  | { kind: 'not_found'; gtin14: string }
  /** Нет сети или внешняя база недоступна, а локально товара нет. */
  | { kind: 'unavailable'; gtin14: string; offline: boolean }
  | { kind: 'invalid'; reason: 'checksum' | 'format' }
  /** QR со ссылкой: показываем только хост, ничего не открываем автоматически. */
  | { kind: 'url'; host: string }
  | { kind: 'text'; value: string }
  /** Маркировка «Честный ЗНАК»: извлекли GTIN, подлинность не проверяется. */
  | {
      kind: 'found_marking';
      item: FoodItem;
      gtin14: string;
      serial: string | null;
      expiry: string | null;
    }
  | { kind: 'marking_not_found'; gtin14: string; serial: string | null; expiry: string | null };

/**
 * Разбирает отсканированный код и ищет товар по цепочке:
 * свои продукты → локальный кэш → сервер (облачный каталог → Open Food Facts).
 * `scannerType` — тип кода от сканера (ean13, ean8, upc_e, qr, datamatrix …).
 */
export async function lookupScannedCode(
  db: SqlExecutor,
  api: ApiClient,
  raw: string,
  scannerType?: string,
): Promise<BarcodeOutcome> {
  const code = classifyScannedCode(raw, scannerType);
  if (code.kind === 'url') return { kind: 'url', host: code.urlHost ?? '' };
  if (code.kind === 'text') return { kind: 'text', value: raw.trim().slice(0, 200) };
  if (code.kind === 'invalid') return { kind: 'invalid', reason: 'format' };

  let gtin14: string;
  let marking: { serial: string | null; expiry: string | null } | null = null;
  if (code.kind === 'gs1') {
    const gs1 = code.gs1!;
    if (!gs1.gtin || !gs1.gtinValid) return { kind: 'invalid', reason: 'checksum' };
    gtin14 = gs1.gtin;
    marking = { serial: gs1.serial, expiry: gs1.expiry };
  } else {
    gtin14 = code.barcode!.gtin14;
  }

  const res = await lookupGtin(db, api, gtin14);
  if (!marking) return res;
  if (res.kind === 'found') return { kind: 'found_marking', item: res.item, gtin14, ...marking };
  if (res.kind === 'not_found') return { kind: 'marking_not_found', gtin14, ...marking };
  return res;
}

/** Ручной ввод цифр штрихкода (EAN-13, EAN-8, UPC-A, GTIN-14). */
export async function lookupTypedBarcode(
  db: SqlExecutor,
  api: ApiClient,
  digits: string,
): Promise<BarcodeOutcome> {
  const clean = digits.replace(/\s|-/g, '');
  if (!/^\d{8,14}$/.test(clean)) return { kind: 'invalid', reason: 'format' };
  const barcode = normalizeBarcode(clean);
  if (!barcode) return { kind: 'invalid', reason: 'checksum' };
  return lookupGtin(db, api, barcode.gtin14);
}

async function lookupGtin(
  db: SqlExecutor,
  api: ApiClient,
  gtin14: string,
): Promise<BarcodeOutcome> {
  const own = await findUserProductByGtin(db, gtin14);
  if (own) {
    const item = await getFoodItem(db, { kind: 'user_product', id: own.id });
    if (item) return { kind: 'found', item, gtin14, from: 'user', stale: false };
  }
  const cached = await findCachedProductByGtin(db, gtin14);
  try {
    // Каталожные товары не устаревают; товар из OFF перепроверяет сервер (он кэширует 30 дней).
    if (cached && cached.source === 'catalog') {
      const item = await getFoodItem(db, { kind: 'product', id: cached.id });
      if (item) return { kind: 'found', item, gtin14, from: 'local', stale: false };
    }
    const res = await api.get<BarcodeLookupResult>(`/products/barcode/${gtin14}`);
    await cacheProduct(db, res.product);
    const item = await getFoodItem(db, { kind: 'product', id: res.product.id });
    if (!item) throw new Error('CACHE_WRITE_FAILED');
    return { kind: 'found', item, gtin14, from: 'server', stale: res.stale };
  } catch (err) {
    const offline = err instanceof NetworkError;
    const upstream = err instanceof ApiRequestError && err.retryable;
    if (err instanceof ApiRequestError && err.code === 'PRODUCT_NOT_FOUND')
      return { kind: 'not_found', gtin14 };
    if (offline || upstream) {
      if (cached) {
        const item = await getFoodItem(db, { kind: 'product', id: cached.id });
        if (item) return { kind: 'found', item, gtin14, from: 'local', stale: true };
      }
      return { kind: 'unavailable', gtin14, offline };
    }
    throw err;
  }
}

// ───────────────────────── Свои продукты ─────────────────────────

export async function saveUserProduct(
  ctx: ActionContext,
  data: UserProductData,
  id?: string,
): Promise<string> {
  const productId = id ?? ctx.newId();
  await ctx.store.save('user_products', productId, data);
  return productId;
}

export async function deleteUserProduct(ctx: ActionContext, id: string): Promise<void> {
  await ctx.store.write(async (w) => {
    await w.remove('user_products', id);
    await w.tx.run(`DELETE FROM food_favorites WHERE kind = 'user_product' AND ref_id = ?`, [id]);
  });
}
