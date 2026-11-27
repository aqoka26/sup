import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SyncEngine } from '../src/core/sync/engine';
import { FakeSyncServer } from './fake-server';
import { PROFILE_ID, serverProfileData, setupStore } from './helpers';

const W1 = '11111111-1111-4111-8111-111111111111';
const W2 = '22222222-2222-4222-8222-222222222222';

const water = (amountMl: number) => ({
  localDate: '2026-11-27',
  amountMl,
  consumedAt: '2026-11-27T09:00:00.000Z',
});

async function setup() {
  const ctx = await setupStore();
  const server = new FakeSyncServer();
  const engine = new SyncEngine({
    db: ctx.db,
    transport: server,
    newId: randomUUID,
    now: ctx.clock.now,
    bus: ctx.store.bus,
    random: () => 0.5,
  });
  return { ...ctx, server, engine };
}

describe('SyncEngine push', () => {
  it('sends pending changes and marks rows synced with the server version', async () => {
    const { db, store, server, engine } = await setup();
    await store.save('water_entries', W1, water(250));
    const summary = await engine.push();
    expect(summary).toMatchObject({ sent: 1, applied: 1 });
    expect(await db.first('SELECT version, sync_status FROM water_entries')).toEqual({
      version: 1,
      sync_status: 'synced',
    });
    expect(await db.all('SELECT * FROM outbox')).toHaveLength(0);
    expect(server.rows.get(W1)?.data).toEqual(water(250));
  });

  it('compacts several edits of one record into a single change with the earliest base version', async () => {
    const { store, server, engine } = await setup();
    await store.save('water_entries', W1, water(150));
    await store.save('water_entries', W1, water(250));
    await store.save('water_entries', W1, water(500));
    await engine.push();
    expect(server.pushes).toHaveLength(1);
    expect(server.pushes[0]).toHaveLength(1);
    expect(server.pushes[0]![0]).toMatchObject({ baseVersion: 0, data: water(500) });
  });

  it('keeps changes and backs off after a network error, then retries', async () => {
    const { db, store, server, engine, clock } = await setup();
    await store.save('water_entries', W1, water(250));
    server.failNextPush = new Error('Network request failed');
    await expect(engine.push()).rejects.toThrow('Network request failed');
    const row = await db.first<{ attempts: number; next_attempt_at: string; last_error: string }>(
      'SELECT attempts, next_attempt_at, last_error FROM outbox',
    );
    expect(row).toMatchObject({ attempts: 1, last_error: 'Network request failed' });
    expect(row!.next_attempt_at > clock.now().toISOString()).toBe(true);

    // До истечения задержки ничего не отправляется.
    expect(await engine.push()).toMatchObject({ sent: 0 });
    clock.advance(60_000);
    expect(await engine.push()).toMatchObject({ sent: 1, applied: 1 });
  });

  it('treats a duplicate (already applied) change as success — idempotent retry', async () => {
    const { db, store, server, engine } = await setup();
    await store.save('water_entries', W1, water(250));
    const { change_id } = (await db.first<{ change_id: string }>('SELECT change_id FROM outbox'))!;
    server.applied.set(change_id, 1);
    server.rows.set(W1, { entity: 'water_entries', version: 1, deleted: false, data: water(250) });
    expect(await engine.push()).toMatchObject({ applied: 1 });
    expect(await db.first('SELECT version, sync_status FROM water_entries')).toEqual({
      version: 1,
      sync_status: 'synced',
    });
  });

  it('marks rejected changes failed and does not resend them', async () => {
    const { db, store, server, engine } = await setup();
    await store.save('water_entries', W1, water(250));
    server.reject.add(W1);
    expect(await engine.push()).toMatchObject({ rejected: 1 });
    expect(await db.first('SELECT status, last_error FROM outbox')).toEqual({
      status: 'failed',
      last_error: 'VALIDATION_ERROR',
    });
    expect(await db.first('SELECT sync_status FROM water_entries')).toEqual({
      sync_status: 'failed',
    });
    expect(await engine.push()).toMatchObject({ sent: 0 });
  });

  it('server_wins conflict replaces local data with the server record', async () => {
    const { db, store, server, engine } = await setup();
    server.seed('water_entries', W1, water(500));
    await store.save('water_entries', W1, water(250));
    server.onConflict = () => 'server_wins';
    expect(await engine.push()).toMatchObject({ conflicts: 1 });
    expect(await db.first('SELECT amount_ml, version, sync_status FROM water_entries')).toEqual({
      amount_ml: 500,
      version: 1,
      sync_status: 'synced',
    });
    expect(await db.all('SELECT * FROM outbox')).toHaveLength(0);
  });

  it('manual conflict keeps both versions until the user resolves it', async () => {
    const { db, store, server, engine } = await setup();
    server.seed('profiles', PROFILE_ID, serverProfileData({ displayName: 'Server' }));
    await engine.pull();
    server.seed('profiles', PROFILE_ID, serverProfileData({ displayName: 'Other device' }));
    await store.patch('profiles', PROFILE_ID, { displayName: 'Phone' });

    expect(await engine.push()).toMatchObject({ conflicts: 1 });
    const [conflict] = await engine.listConflicts();
    expect(conflict).toMatchObject({
      entity: 'profiles',
      entityId: PROFILE_ID,
      serverVersion: 2,
      local: expect.objectContaining({ displayName: 'Phone' }),
      server: expect.objectContaining({ displayName: 'Other device' }),
    });
    expect(await db.first('SELECT sync_status FROM profile')).toEqual({ sync_status: 'conflict' });
    // Пока конфликт открыт, запись не отправляется повторно.
    expect(await engine.push()).toMatchObject({ sent: 0 });

    await engine.resolveConflict(conflict!.id, 'local');
    expect(await engine.push()).toMatchObject({ applied: 1 });
    expect(server.rows.get(PROFILE_ID)?.data).toMatchObject({ displayName: 'Phone' });
    expect(await db.first('SELECT display_name, version, sync_status FROM profile')).toEqual({
      display_name: 'Phone',
      version: 3,
      sync_status: 'synced',
    });
    expect(await engine.listConflicts()).toHaveLength(0);
  });

  it('resolving a conflict with the server version discards local edits', async () => {
    const { db, store, server, engine } = await setup();
    server.seed('profiles', PROFILE_ID, serverProfileData({ displayName: 'Server' }));
    await engine.pull();
    server.seed('profiles', PROFILE_ID, serverProfileData({ displayName: 'Other device' }));
    await store.patch('profiles', PROFILE_ID, { displayName: 'Phone' });
    await engine.push();
    const [conflict] = await engine.listConflicts();
    await engine.resolveConflict(conflict!.id, 'server');
    expect(await db.first('SELECT display_name, version, sync_status FROM profile')).toEqual({
      display_name: 'Other device',
      version: 2,
      sync_status: 'synced',
    });
    expect(await db.all('SELECT * FROM outbox')).toHaveLength(0);
  });

  it('sends deletes as tombstones', async () => {
    const { db, store, server, engine } = await setup();
    await store.save('water_entries', W1, water(250));
    await engine.push();
    await store.remove('water_entries', W1);
    await engine.push();
    expect(server.rows.get(W1)).toMatchObject({ deleted: true, version: 2 });
    expect(await db.first('SELECT version, sync_status FROM water_entries')).toEqual({
      version: 2,
      sync_status: 'synced',
    });
  });
});

describe('SyncEngine pull', () => {
  it('applies server changes page by page and stores the cursor', async () => {
    const { db, server, engine } = await setup();
    server.seed(
      'profiles',
      PROFILE_ID,
      serverProfileData({ displayName: 'Аня', equipment: ['гантели'] }),
    );
    for (let i = 0; i < 450; i++) server.seed('water_entries', randomUUID(), water(100 + (i % 10)));
    expect(await engine.pull()).toBe(451);
    expect(await db.first('SELECT count(*) AS n FROM water_entries')).toEqual({ n: 450 });
    expect(await db.first('SELECT display_name, equipment_json FROM profile')).toEqual({
      display_name: 'Аня',
      equipment_json: '["гантели"]',
    });
    expect(await db.first("SELECT value FROM sync_state WHERE key = 'pull_cursor'")).toEqual({
      value: '451',
    });
    expect(await engine.pull()).toBe(0);
  });

  it('does not overwrite records with unsent local edits', async () => {
    const { db, store, server, engine } = await setup();
    server.seed('water_entries', W1, water(500));
    await store.save('water_entries', W1, water(250));
    await engine.pull();
    expect(await db.first('SELECT amount_ml FROM water_entries')).toEqual({ amount_ml: 250 });
  });

  it('applies server tombstones', async () => {
    const { db, server, engine } = await setup();
    server.seed('water_entries', W2, water(300));
    await engine.pull();
    server.rows.set(W2, { entity: 'water_entries', version: 2, deleted: true, data: null });
    server.log.push({ seq: server.log.length + 1, entity: 'water_entries', id: W2 });
    await engine.pull();
    expect(
      await db.first('SELECT deleted_at IS NOT NULL AS d, version FROM water_entries'),
    ).toEqual({
      d: 1,
      version: 2,
    });
  });

  it('sync() records the time of the last successful sync and the last error', async () => {
    const { store, server, engine } = await setup();
    await store.save('water_entries', W1, water(250));
    server.failNextPush = new Error('offline');
    await expect(engine.sync()).rejects.toThrow('offline');
    expect(await engine.status()).toMatchObject({
      pending: 1,
      lastError: 'offline',
      lastSyncAt: null,
    });
  });

  it('runs one sync at a time', async () => {
    const { store, server, engine } = await setup();
    await store.save('water_entries', W1, water(250));
    await Promise.all([engine.sync(), engine.sync(), engine.sync()]);
    expect(server.pushes).toHaveLength(1);
    expect(await engine.status()).toMatchObject({ pending: 0, conflicts: 0 });
  });
});
