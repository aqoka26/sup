import { describe, expect, it } from 'vitest';
import { InvalidLocalDataError } from '../src/core/sync/store';
import { setupStore } from './helpers';

const WATER_ID = '11111111-1111-4111-8111-111111111111';

describe('LocalStore', () => {
  it('writes the row and the outbox entry in one transaction', async () => {
    const { db, store } = await setupStore();
    let notified = 0;
    store.bus.subscribe(() => notified++);
    await store.save('water_entries', WATER_ID, {
      localDate: '2026-11-27',
      amountMl: 250,
      consumedAt: '2026-11-27T09:00:00.000Z',
    });
    const row = await db.first<Record<string, unknown>>('SELECT * FROM water_entries');
    expect(row).toMatchObject({ id: WATER_ID, amount_ml: 250, version: 0, sync_status: 'pending' });
    const outbox = await db.all<Record<string, unknown>>('SELECT * FROM outbox');
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ entity: 'water_entries', op: 'upsert', base_version: 0 });
    expect(JSON.parse(String(outbox[0]!.data_json))).toEqual({
      localDate: '2026-11-27',
      amountMl: 250,
      consumedAt: '2026-11-27T09:00:00.000Z',
    });
    expect(notified).toBe(1);
  });

  it('rejects invalid data and writes nothing', async () => {
    const { db, store } = await setupStore();
    await expect(
      store.save('water_entries', WATER_ID, {
        localDate: '2026-11-27',
        amountMl: 99999,
        consumedAt: '2026-11-27T09:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(InvalidLocalDataError);
    expect(await db.all('SELECT * FROM water_entries')).toHaveLength(0);
    expect(await db.all('SELECT * FROM outbox')).toHaveLength(0);
  });

  it('rolls back every write of a batch when one fails', async () => {
    const { db, store } = await setupStore();
    await expect(
      store.write(async (w) => {
        await w.save('water_entries', WATER_ID, {
          localDate: '2026-11-27',
          amountMl: 250,
          consumedAt: '2026-11-27T09:00:00.000Z',
        });
        await w.patch('profiles', WATER_ID, { displayName: 'x' });
      }),
    ).rejects.toThrow('NOT_FOUND');
    expect(await db.all('SELECT * FROM water_entries')).toHaveLength(0);
    expect(await db.all('SELECT * FROM outbox')).toHaveLength(0);
  });

  it('remove writes a tombstone and a delete change based on the synced version', async () => {
    const { db, store } = await setupStore();
    await store.save('water_entries', WATER_ID, {
      localDate: '2026-11-27',
      amountMl: 250,
      consumedAt: '2026-11-27T09:00:00.000Z',
    });
    await db.run("UPDATE water_entries SET version = 3, sync_status = 'synced'");
    await db.run('DELETE FROM outbox');
    await store.remove('water_entries', WATER_ID);
    expect(await db.first('SELECT deleted_at IS NOT NULL AS d FROM water_entries')).toEqual({
      d: 1,
    });
    expect(await db.first('SELECT op, base_version, data_json FROM outbox')).toEqual({
      op: 'delete',
      base_version: 3,
      data_json: null,
    });
  });

  it('a new edit replaces changes the server rejected', async () => {
    const { db, store } = await setupStore();
    const data = { localDate: '2026-11-27', amountMl: 250, consumedAt: '2026-11-27T09:00:00.000Z' };
    await store.save('water_entries', WATER_ID, data);
    await db.run("UPDATE outbox SET status = 'failed'");
    await store.save('water_entries', WATER_ID, { ...data, amountMl: 300 });
    const rows = await db.all<{ status: string }>('SELECT status FROM outbox');
    expect(rows).toEqual([{ status: 'pending' }]);
  });
});
