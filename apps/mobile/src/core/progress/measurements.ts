import { toLocalDate } from '@volt/calculations';
import {
  bodyMeasurementDataSchema,
  type BodyMeasurementData,
  type MEASUREMENT_METRICS,
} from '@volt/validation';
import type { ActionContext } from '../data/actions';
import type { MeasurementRecord } from '../data/queries';
import type { SqlExecutor } from '../db/types';
import { rowToData } from '../sync/entities';

export type MeasurementMetric = (typeof MEASUREMENT_METRICS)[number];
export type MeasurementSide = 'none' | 'left' | 'right';
export type BodyFatMethod =
  'bia_scale' | 'calipers' | 'dexa' | 'navy_formula' | 'visual_estimate' | 'other';
export type MeasurementValue = BodyMeasurementData['values'][number];

/** Парные части тела — замеряются отдельно слева и справа. */
export const PAIRED_METRICS: ReadonlySet<MeasurementMetric> = new Set([
  'biceps',
  'forearm',
  'quadriceps',
  'calf',
]);

export const CIRCUMFERENCE_METRICS: readonly MeasurementMetric[] = [
  'chest',
  'waist',
  'hips',
  'neck',
  'shoulders',
  'biceps',
  'forearm',
  'quadriceps',
  'calf',
];

export class MeasurementError extends Error {
  constructor(readonly code: 'EMPTY' | 'INVALID') {
    super(code === 'EMPTY' ? 'Заполни хотя бы один показатель' : 'Проверь значения замера');
  }
}

export interface MeasurementInput {
  measuredAt: Date;
  values: MeasurementValue[];
  note: string | null;
}

/**
 * Новый замер всегда создаётся новой записью: история не перезаписывается.
 * Если в замере есть вес, он же обновляет текущий вес в профиле — в одной транзакции.
 */
export async function saveMeasurement(
  ctx: ActionContext,
  input: MeasurementInput,
  profileId: string | null,
): Promise<string> {
  if (input.values.length === 0) throw new MeasurementError('EMPTY');
  const data = {
    localDate: toLocalDate(input.measuredAt, ctx.timeZone),
    measuredAt: input.measuredAt.toISOString(),
    note: input.note?.trim() ? input.note.trim() : null,
    source: 'manual' as const,
    values: input.values.map((v) => ({
      ...v,
      value: Math.round(v.value * 10) / 10,
      method: v.metric === 'body_fat_percent' ? (v.method ?? null) : null,
    })),
  };
  const parsed = bodyMeasurementDataSchema.safeParse(data);
  if (!parsed.success) throw new MeasurementError('INVALID');
  const id = ctx.newId();
  const weight = parsed.data.values.find((v) => v.metric === 'weight');
  await ctx.store.write(async (w) => {
    await w.save('body_measurements', id, parsed.data);
    if (weight && profileId) {
      const kg =
        weight.unit === 'lb' ? Math.round(weight.value * 0.45359237 * 10) / 10 : weight.value;
      await w.patch('profiles', profileId, { currentWeightKg: kg });
    }
  });
  return id;
}

export async function deleteMeasurement(ctx: ActionContext, id: string): Promise<void> {
  await ctx.store.remove('body_measurements', id);
}

interface Row extends Record<string, unknown> {
  id: string;
  version: number;
  sync_status: string;
}

/** Все замеры начиная с даты (или вся история) — от старых к новым. */
export async function listMeasurementsSince(
  db: SqlExecutor,
  fromDate: string | null,
): Promise<MeasurementRecord[]> {
  const rows = await db.all<Row>(
    `SELECT * FROM body_measurements WHERE deleted_at IS NULL AND (? IS NULL OR local_date >= ?)
     ORDER BY measured_at`,
    [fromDate, fromDate],
  );
  return rows.map((r) => ({
    ...(rowToData('body_measurements', r) as BodyMeasurementData),
    id: r.id,
    version: r.version,
    syncStatus: r.sync_status,
  }));
}

/** Последнее известное значение каждого показателя (по стороне) — для формы нового замера. */
export function latestValues(
  measurements: readonly MeasurementRecord[],
): Map<string, MeasurementValue & { localDate: string }> {
  const out = new Map<string, MeasurementValue & { localDate: string }>();
  const sorted = [...measurements].sort((a, b) => b.measuredAt.localeCompare(a.measuredAt));
  for (const m of sorted) {
    for (const v of m.values) {
      const key = `${v.metric}:${v.side}`;
      if (!out.has(key)) out.set(key, { ...v, localDate: m.localDate });
    }
  }
  return out;
}
