import { toLocalDate } from '@volt/calculations';
import {
  recoveryEntryDataSchema,
  supplementEntryDataSchema,
  type RecoveryEntryData,
  type SupplementEntryData,
} from '@volt/validation';
import type { ActionContext } from '../data/actions';
import type { SqlExecutor } from '../db/types';
import { rowToData } from '../sync/entities';

export type RecoveryRecord = RecoveryEntryData & { id: string };
export type SupplementRecord = SupplementEntryData & { id: string };

interface Row extends Record<string, unknown> {
  id: string;
}

export const EMPTY_RECOVERY = (localDate: string): RecoveryEntryData => ({
  localDate,
  sleepQuality: null,
  fatigue: null,
  stress: null,
  soreness: null,
  readiness: null,
  notes: null,
  sleepMinutes: null,
  steps: null,
  restingHeartRate: null,
  dataSources: [],
});

export async function getRecovery(
  db: SqlExecutor,
  localDate: string,
): Promise<RecoveryRecord | null> {
  const row = await db.first<Row>(
    'SELECT * FROM recovery_entries WHERE local_date = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1',
    [localDate],
  );
  return row ? { ...(rowToData('recovery_entries', row) as RecoveryEntryData), id: row.id } : null;
}

export async function listRecovery(
  db: SqlExecutor,
  fromDate: string | null,
): Promise<RecoveryRecord[]> {
  const rows = await db.all<Row>(
    `SELECT * FROM recovery_entries WHERE deleted_at IS NULL AND (? IS NULL OR local_date >= ?)
     ORDER BY local_date`,
    [fromDate, fromDate],
  );
  return rows.map((r) => ({
    ...(rowToData('recovery_entries', r) as RecoveryEntryData),
    id: r.id,
  }));
}

/**
 * Запись восстановления — одна на день: повторное сохранение обновляет запись дня,
 * не создавая дубликат. Поля, не переданные в patch, сохраняются.
 */
export async function saveRecovery(
  ctx: ActionContext,
  localDate: string,
  patch: Partial<Omit<RecoveryEntryData, 'localDate'>>,
): Promise<string> {
  const existing = await getRecovery(ctx.store.db, localDate);
  const { id: _id, ...current } = existing ?? { id: '', ...EMPTY_RECOVERY(localDate) };
  const merged = { ...current, ...patch, localDate };
  if (patch.dataSources) {
    merged.dataSources = [...new Set([...current.dataSources, ...patch.dataSources])].slice(0, 10);
  }
  const data = recoveryEntryDataSchema.parse(merged);
  const id = existing?.id ?? ctx.newId();
  await ctx.store.save('recovery_entries', id, data);
  return id;
}

export async function logSupplement(
  ctx: ActionContext,
  name: string,
  dosage: string | null,
  at: Date = ctx.now(),
): Promise<string> {
  const data = supplementEntryDataSchema.parse({
    name,
    dosage: dosage?.trim() ? dosage.trim() : null,
    takenAt: at.toISOString(),
    localDate: toLocalDate(at, ctx.timeZone),
  });
  const id = ctx.newId();
  await ctx.store.save('supplement_entries', id, data);
  return id;
}

export async function deleteSupplement(ctx: ActionContext, id: string): Promise<void> {
  await ctx.store.remove('supplement_entries', id);
}

export async function listSupplements(db: SqlExecutor, limit = 50): Promise<SupplementRecord[]> {
  const rows = await db.all<Row>(
    'SELECT * FROM supplement_entries WHERE deleted_at IS NULL ORDER BY taken_at DESC LIMIT ?',
    [limit],
  );
  return rows.map((r) => ({
    ...(rowToData('supplement_entries', r) as SupplementEntryData),
    id: r.id,
  }));
}

/** Названия и последние дозировки добавок — для повторного добавления одним нажатием. */
export async function recentSupplements(
  db: SqlExecutor,
): Promise<{ name: string; dosage: string | null }[]> {
  const rows = await db.all<{ name: string; dosage: string | null }>(
    `SELECT name, dosage FROM supplement_entries s WHERE deleted_at IS NULL AND taken_at = (
       SELECT max(taken_at) FROM supplement_entries t WHERE t.name = s.name AND t.deleted_at IS NULL)
     GROUP BY name ORDER BY max(taken_at) DESC LIMIT 8`,
  );
  return rows;
}
