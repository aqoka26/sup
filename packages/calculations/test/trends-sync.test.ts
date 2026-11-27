import { describe, expect, it } from 'vitest';
import type { SyncChange } from '@volt/types';
import {
  addDays,
  backoffDelayMs,
  compactOutbox,
  dedupeBy,
  dedupeKey,
  linearTrend,
  movingAverage,
  resolveConflict,
  suggestCalorieAdjustment,
} from '../src';

describe('moving average', () => {
  it('uses calendar windows and skips missing days (no zeros)', () => {
    const r = movingAverage(
      [
        { date: '2026-11-01', value: 80 },
        { date: '2026-11-03', value: 82 },
        { date: '2026-11-10', value: 78 },
      ],
      7,
    );
    expect(r.map((p) => p.value)).toEqual([80, 81, 78]);
  });
});

describe('linear trend', () => {
  it('fits slope per day', () => {
    const t = linearTrend(
      [0, 1, 2, 3].map((i) => ({ date: addDays('2026-11-01', i), value: 80 - 0.1 * i })),
    )!;
    expect(t.slopePerDay).toBeCloseTo(-0.1, 6);
  });
});

function series(days: number, start: number, perDay: number) {
  return Array.from({ length: days }, (_, i) => ({
    date: addDays('2026-10-31', i),
    value: start + perDay * i,
  }));
}
const allDays = (n: number) => Array.from({ length: n }, (_, i) => addDays('2026-10-31', i));

describe('adaptive calories', () => {
  const today = addDays('2026-10-31', 27);
  it('does not react to too little data', () => {
    const r = suggestCalorieAdjustment({
      weights: series(3, 80, 0),
      loggedDays: allDays(28),
      currentTargetKcal: 2500,
      goal: 'fat_loss',
      today,
    });
    expect(r.status).toBe('insufficient_data');
    expect(r.suggestedDeltaKcal).toBe(0);
  });
  it('requires diary adherence', () => {
    const r = suggestCalorieAdjustment({
      weights: series(28, 80, 0),
      loggedDays: allDays(10),
      currentTargetKcal: 2500,
      goal: 'fat_loss',
      today,
    });
    expect(r.status).toBe('low_adherence');
  });
  it('suggests a small, bounded decrease when fat loss stalls', () => {
    const r = suggestCalorieAdjustment({
      weights: series(28, 80, 0),
      loggedDays: allDays(28),
      currentTargetKcal: 2500,
      goal: 'fat_loss',
      today,
    });
    expect(r.status).toBe('suggest_decrease');
    expect(r.suggestedDeltaKcal).toBe(-150);
    expect(r.requiresConfirmation).toBe(true);
  });
  it('is on track when the trend is in range', () => {
    const r = suggestCalorieAdjustment({
      weights: series(28, 80, -0.07),
      loggedDays: allDays(28),
      currentTargetKcal: 2500,
      goal: 'fat_loss',
      today,
    });
    expect(r.status).toBe('on_track');
  });
  it('ignores data before the goal changed', () => {
    const r = suggestCalorieAdjustment({
      weights: series(28, 80, 0),
      loggedDays: allDays(28),
      currentTargetKcal: 2500,
      goal: 'fat_loss',
      today,
      goalChangedOn: addDays(today, -5),
    });
    expect(r.status).toBe('insufficient_data');
  });
});

const change = (p: Partial<SyncChange>): SyncChange => ({
  changeId: 'c1',
  entity: 'water_entries',
  entityId: 'e1',
  op: 'upsert',
  baseVersion: 1,
  data: { amountMl: 250 },
  clientUpdatedAt: '2026-11-27T10:00:00.000Z',
  ...p,
});

describe('conflict resolution', () => {
  const server = {
    version: 3,
    deleted: false,
    data: { amountMl: 500 },
    updatedAt: '2026-11-27T09:00:00.000Z',
  };
  it('profiles and goals require manual resolution', () => {
    expect(resolveConflict(change({ entity: 'profiles' }), server)).toEqual({ kind: 'manual' });
  });
  it('last-writer-wins by client timestamp for journal entities', () => {
    expect(resolveConflict(change({}), server)).toEqual({
      kind: 'apply',
      data: { amountMl: 250 },
      deleted: false,
    });
    expect(
      resolveConflict(change({ clientUpdatedAt: '2026-11-27T08:00:00.000Z' }), server),
    ).toEqual({ kind: 'keep_server' });
  });
  it('server tombstone wins over a stale edit', () => {
    expect(resolveConflict(change({}), { ...server, deleted: true })).toEqual({
      kind: 'keep_server',
    });
  });
  it('three-way merges non-overlapping field edits', () => {
    const r = resolveConflict(
      change({ entity: 'body_measurements', data: { note: 'утро', waistCm: 80 } }),
      {
        ...server,
        data: { note: null, waistCm: 81 },
        baseData: { note: null, waistCm: 80 },
      },
    );
    expect(r).toEqual({ kind: 'apply', data: { note: 'утро', waistCm: 81 }, deleted: false });
  });
  it('flags overlapping field edits as manual conflicts', () => {
    const r = resolveConflict(change({ entity: 'body_measurements', data: { waistCm: 79 } }), {
      ...server,
      data: { waistCm: 81 },
      baseData: { waistCm: 80 },
    });
    expect(r).toEqual({ kind: 'manual' });
  });
});

describe('outbox compaction and dedupe', () => {
  it('keeps the latest change per record with the earliest base version', () => {
    const out = compactOutbox([
      change({ changeId: 'a', baseVersion: 2, data: { amountMl: 100 } }),
      change({ changeId: 'a', baseVersion: 2 }),
      change({ changeId: 'b', baseVersion: 3, data: { amountMl: 300 } }),
      change({ changeId: 'c', entityId: 'e2' }),
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ changeId: 'b', baseVersion: 2, data: { amountMl: 300 } });
  });
  it('dedupes imported records by key', () => {
    const items = [
      { source: 'hc', type: 'steps', at: '2026-11-27', value: 1000 },
      { source: 'hc', type: 'steps', at: '2026-11-27', value: 1000 },
      { source: 'manual', type: 'steps', at: '2026-11-27', value: 1000 },
    ];
    expect(dedupeBy(items, dedupeKey)).toHaveLength(2);
  });
});

describe('backoff', () => {
  it('grows exponentially with full jitter and a cap', () => {
    expect(backoffDelayMs(0, 1000, 60_000, () => 0.999)).toBe(999);
    expect(backoffDelayMs(3, 1000, 60_000, () => 0.5)).toBe(4000);
    expect(backoffDelayMs(20, 1000, 60_000, () => 0.999)).toBe(59_940);
  });
});
