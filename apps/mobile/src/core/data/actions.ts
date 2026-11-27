import { toLocalDate } from '@volt/calculations';
import type { LocalStore } from '../sync/store';

export interface ActionContext {
  store: LocalStore;
  newId: () => string;
  now: () => Date;
  timeZone: string;
}

export const WATER_PRESETS_ML = [150, 250, 500] as const;

export async function addWater(ctx: ActionContext, amountMl: number): Promise<string> {
  const at = ctx.now();
  const id = ctx.newId();
  await ctx.store.save('water_entries', id, {
    localDate: toLocalDate(at, ctx.timeZone),
    amountMl: Math.round(amountMl),
    consumedAt: at.toISOString(),
  });
  return id;
}

/** Отмена последней записи воды за день. Возвращает false, если отменять нечего. */
export async function undoLastWater(ctx: ActionContext): Promise<boolean> {
  const localDate = toLocalDate(ctx.now(), ctx.timeZone);
  const last = await ctx.store.db.first<{ id: string }>(
    'SELECT id FROM water_entries WHERE local_date = ? AND deleted_at IS NULL ORDER BY consumed_at DESC, updated_at DESC LIMIT 1',
    [localDate],
  );
  if (!last) return false;
  await ctx.store.remove('water_entries', last.id);
  return true;
}

/**
 * Записывает вес: новый замер и текущий вес в профиле — одной транзакцией.
 */
export async function logWeight(
  ctx: ActionContext,
  weightKg: number,
  profileId: string | null,
): Promise<string> {
  const at = ctx.now();
  const id = ctx.newId();
  const value = Math.round(weightKg * 10) / 10;
  await ctx.store.write(async (w) => {
    await w.save('body_measurements', id, {
      localDate: toLocalDate(at, ctx.timeZone),
      measuredAt: at.toISOString(),
      note: null,
      source: 'manual',
      values: [{ metric: 'weight', side: 'none', value, unit: 'kg' }],
    });
    if (profileId) await w.patch('profiles', profileId, { currentWeightKg: value });
  });
  return id;
}
