import { describe, expect, it } from 'vitest';
import {
  bodyMeasurementDataSchema,
  emailRegisterSchema,
  parseSyncData,
  syncPushSchema,
} from '../src';

describe('validation', () => {
  it('normalizes email and enforces password length', () => {
    const ok = emailRegisterSchema.parse({
      email: ' User@Example.COM ',
      password: 'correct horse battery',
    });
    expect(ok.email).toBe('user@example.com');
    expect(emailRegisterSchema.safeParse({ email: 'a@b.co', password: 'short' }).success).toBe(
      false,
    );
  });
  it('rejects mismatched measurement units and sides', () => {
    const base = { localDate: '2026-11-27', measuredAt: '2026-11-27T08:00:00.000Z', note: null };
    expect(
      bodyMeasurementDataSchema.safeParse({
        ...base,
        values: [{ metric: 'weight', value: 80, unit: 'cm' }],
      }).success,
    ).toBe(false);
    expect(
      bodyMeasurementDataSchema.safeParse({
        ...base,
        values: [{ metric: 'waist', side: 'left', value: 80, unit: 'cm' }],
      }).success,
    ).toBe(false);
    const ok = bodyMeasurementDataSchema.safeParse({
      ...base,
      values: [
        { metric: 'biceps', side: 'left', value: 38, unit: 'cm' },
        { metric: 'biceps', side: 'right', value: 38.5, unit: 'cm' },
      ],
    });
    expect(ok.success).toBe(true);
  });
  it('rejects duplicate metrics in one measurement', () => {
    const r = bodyMeasurementDataSchema.safeParse({
      localDate: '2026-11-27',
      measuredAt: '2026-11-27T08:00:00.000Z',
      note: null,
      values: [
        { metric: 'weight', value: 80, unit: 'kg' },
        { metric: 'weight', value: 81, unit: 'kg' },
      ],
    });
    expect(r.success).toBe(false);
  });
  it('validates sync push envelopes and entity data', () => {
    const change = {
      changeId: '7b0d4f8e-3c55-4c6a-9d1e-0a6b8f2d9c11',
      entity: 'water_entries',
      entityId: '1f7c3a2e-9b8d-4e6f-a5c4-3b2a1d0e9f87',
      op: 'upsert',
      baseVersion: 0,
      data: { localDate: '2026-11-27', amountMl: 250, consumedAt: '2026-11-27T10:00:00.000Z' },
      clientUpdatedAt: '2026-11-27T10:00:00.000Z',
    };
    expect(syncPushSchema.safeParse({ changes: [change] }).success).toBe(true);
    expect(syncPushSchema.safeParse({ changes: [{ ...change, entity: 'users' }] }).success).toBe(
      false,
    );
    expect(parseSyncData('water_entries', change.data).success).toBe(true);
    expect(parseSyncData('water_entries', { ...change.data, amountMl: 0 }).success).toBe(false);
  });
});
