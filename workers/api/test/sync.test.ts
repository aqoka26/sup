import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { call, change, guest, registered, uuid } from './helpers';

const water = (amountMl: number) => ({
  localDate: '2026-11-27',
  amountMl,
  consumedAt: '2026-11-27T10:00:00.000Z',
});
const goal = (calories: number, isActive = true) => ({
  goalType: 'muscle_gain',
  calories,
  proteinG: 150,
  fatG: 70,
  carbsG: 350,
  waterMl: 2500,
  manualCalories: false,
  isActive,
  startedAt: '2026-11-27T00:00:00.000Z',
});

async function push(token: string, ...changes: unknown[]) {
  const r = await call('/sync/push', { token, body: { changes } });
  expect(r.status).toBe(200);
  return r.json.results as Array<{
    status: string;
    version?: number;
    errorCode?: string;
    resolution?: string;
    serverRecord?: { version: number; data: Record<string, unknown> | null };
  }>;
}

describe('sync push/pull', () => {
  it('applies a new record, pulls it with cursor and increments versions', async () => {
    const u = await registered();
    const id = uuid();
    const [created] = await push(u.accessToken, change('water_entries', id, water(250)));
    expect(created).toMatchObject({ status: 'applied', version: 1 });

    const pull1 = await call('/sync/pull?cursor=0', { token: u.accessToken });
    const rec = pull1.json.records.find((r: { entityId: string }) => r.entityId === id);
    expect(rec).toMatchObject({
      entity: 'water_entries',
      version: 1,
      deleted: false,
      data: { amountMl: 250 },
    });

    const [updated] = await push(u.accessToken, change('water_entries', id, water(300), 1));
    expect(updated).toMatchObject({ status: 'applied', version: 2 });

    const pull2 = await call(`/sync/pull?cursor=${pull1.json.nextCursor}`, {
      token: u.accessToken,
    });
    expect(pull2.json.records).toHaveLength(1);
    expect(pull2.json.records[0]).toMatchObject({
      entityId: id,
      version: 2,
      data: { amountMl: 300 },
    });
  });

  it('is idempotent for a repeated changeId', async () => {
    const u = await registered();
    const c = change('water_entries', uuid(), water(500));
    const [first] = await push(u.accessToken, c);
    const [again] = await push(u.accessToken, c);
    expect(first!.status).toBe('applied');
    expect(again).toMatchObject({ status: 'duplicate', version: 1 });
    const count = await env.DB.prepare('SELECT count(*) AS n FROM water_entries WHERE id = ?')
      .bind(c.entityId)
      .first<{ n: number }>();
    expect(count!.n).toBe(1);
  });

  it('propagates deletes as tombstones', async () => {
    const u = await registered();
    const id = uuid();
    await push(u.accessToken, change('water_entries', id, water(150)));
    const [del] = await push(u.accessToken, change('water_entries', id, null, 1, 'delete'));
    expect(del).toMatchObject({ status: 'applied', version: 2 });
    const pull = await call('/sync/pull?cursor=0', { token: u.accessToken });
    expect(pull.json.records.find((r: { entityId: string }) => r.entityId === id)).toMatchObject({
      deleted: true,
      data: null,
      version: 2,
    });
  });

  it('resolves stale journal edits by last-writer-wins', async () => {
    const u = await registered();
    const id = uuid();
    await push(u.accessToken, change('water_entries', id, water(250)));
    await push(u.accessToken, change('water_entries', id, water(400), 1));
    const [stale] = await push(
      u.accessToken,
      change('water_entries', id, water(999), 1, 'upsert', '2000-01-01T00:00:00.000Z'),
    );
    expect(stale).toMatchObject({ status: 'conflict', resolution: 'server_wins' });
    expect(stale!.serverRecord!.data!.amountMl).toBe(400);
    const [newer] = await push(
      u.accessToken,
      change('water_entries', id, water(600), 1, 'upsert', '2099-01-01T00:00:00.000Z'),
    );
    expect(newer).toMatchObject({ status: 'applied', version: 3 });
  });

  it('keeps both versions of a conflicting profile edit for manual resolution', async () => {
    const u = await registered();
    const me = await call('/users/me', { token: u.accessToken });
    const profile = { ...me.json.profile };
    const { id, version } = profile;
    delete profile.id;
    delete profile.version;
    const [ok] = await push(
      u.accessToken,
      change('profiles', id, { ...profile, displayName: 'Телефон' }, version),
    );
    expect(ok).toMatchObject({ status: 'applied', version: 2 });
    const [conflict] = await push(
      u.accessToken,
      change('profiles', id, { ...profile, displayName: 'Планшет' }, version),
    );
    expect(conflict).toMatchObject({ status: 'conflict', resolution: 'manual' });
    expect(conflict!.serverRecord!.data!.displayName).toBe('Телефон');
    const status = await call('/sync/status', { token: u.accessToken });
    expect(status.json.openConflicts).toBe(1);
  });

  it('does not allow creating or deleting a profile from the client', async () => {
    const u = await registered();
    const me = await call('/users/me', { token: u.accessToken });
    const [del] = await push(
      u.accessToken,
      change('profiles', me.json.profile.id, null, 1, 'delete'),
    );
    expect(del).toMatchObject({ status: 'rejected', errorCode: 'NOT_DELETABLE' });
  });

  it('rejects invalid entity data', async () => {
    const u = await registered();
    const [r] = await push(
      u.accessToken,
      change('water_entries', uuid(), { localDate: 'yesterday', amountMl: -5 }),
    );
    expect(r).toMatchObject({ status: 'rejected', errorCode: 'VALIDATION_ERROR' });
  });

  it('keeps exactly one active goal and logs the deactivation for other devices', async () => {
    const u = await registered();
    const g1 = uuid();
    const g2 = uuid();
    await push(u.accessToken, change('user_goals', g1, goal(2800)));
    const [second] = await push(u.accessToken, change('user_goals', g2, goal(3000)));
    expect(second!.status).toBe('applied');
    const me = await call('/users/me', { token: u.accessToken });
    expect(me.json.activeGoal).toMatchObject({ id: g2, calories: 3000 });
    const pull = await call('/sync/pull?cursor=0', { token: u.accessToken });
    expect(pull.json.records.find((r: { entityId: string }) => r.entityId === g1)).toMatchObject({
      version: 2,
      data: { isActive: false },
    });
  });

  it('round-trips body measurements with paired values without overwriting history', async () => {
    const u = await registered();
    const m1 = uuid();
    const m2 = uuid();
    const data = (waist: number) => ({
      localDate: '2026-11-27',
      measuredAt: '2026-11-27T07:30:00.000Z',
      note: null,
      values: [
        { metric: 'weight', value: 80.4, unit: 'kg' },
        { metric: 'waist', value: waist, unit: 'cm' },
        { metric: 'biceps', side: 'left', value: 38, unit: 'cm' },
        { metric: 'biceps', side: 'right', value: 38.5, unit: 'cm' },
      ],
    });
    await push(
      u.accessToken,
      change('body_measurements', m1, data(82)),
      change('body_measurements', m2, data(81)),
    );
    const pull = await call('/sync/pull?cursor=0', { token: u.accessToken });
    const rec1 = pull.json.records.find((r: { entityId: string }) => r.entityId === m1);
    const rec2 = pull.json.records.find((r: { entityId: string }) => r.entityId === m2);
    expect(rec1.data.values).toHaveLength(4);
    expect(rec1.data.values.find((v: { metric: string }) => v.metric === 'waist').value).toBe(82);
    expect(rec2.data.values.find((v: { metric: string }) => v.metric === 'waist').value).toBe(81);
  });

  it('syncs a full workout: session → exercise → sets in one push', async () => {
    const u = await registered();
    const exerciseId = 'ex-test-bench';
    await env.DB.prepare(
      `INSERT INTO exercises (id, slug, name_ru, name_en, primary_muscle_id, exercise_type, load_type, difficulty, status, created_at, updated_at)
       VALUES (?, ?, 'Жим лёжа (тест)', 'Bench press (test)', 'chest', 'strength', 'external', 'beginner', 'published', ?, ?)`,
    )
      .bind(exerciseId, exerciseId, '2026-11-27T00:00:00.000Z', '2026-11-27T00:00:00.000Z')
      .run();
    const sessionId = uuid();
    const wseId = uuid();
    const results = await push(
      u.accessToken,
      change('workout_sessions', sessionId, {
        programDayId: null,
        name: 'Грудь',
        status: 'active',
        localDate: '2026-11-27',
        startedAt: '2026-11-27T17:00:00.000Z',
        finishedAt: null,
        pausedTotalMs: 0,
        perceivedDifficulty: null,
        bodyweightKg: 80,
        notes: null,
      }),
      change('workout_session_exercises', wseId, {
        sessionId,
        exerciseId,
        userExerciseId: null,
        sortOrder: 0,
        supersetGroup: null,
        repMin: 8,
        repMax: 12,
        restSec: 120,
        notes: null,
      }),
      ...[0, 1, 2].map((i) =>
        change('workout_sets', uuid(), {
          sessionExerciseId: wseId,
          setIndex: i,
          setType: 'working',
          loadType: 'external',
          weightKg: 80,
          reps: 10,
          durationSec: null,
          distanceM: null,
          rpe: 8,
          rir: null,
          unilateral: false,
          completed: true,
          completedAt: '2026-11-27T17:10:00.000Z',
        }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([
      'applied',
      'applied',
      'applied',
      'applied',
      'applied',
    ]);
  });

  it('paginates pull with hasMore', async () => {
    const u = await registered();
    await push(
      u.accessToken,
      ...Array.from({ length: 5 }, () => change('water_entries', uuid(), water(100))),
    );
    const p1 = await call('/sync/pull?cursor=0&limit=3', { token: u.accessToken });
    expect(p1.json.hasMore).toBe(true);
    const p2 = await call(`/sync/pull?cursor=${p1.json.nextCursor}&limit=3`, {
      token: u.accessToken,
    });
    expect(p2.json.hasMore).toBe(false);
    // profile (1) + 5 water entries
    expect(p1.json.records.length + p2.json.records.length).toBe(6);
  });
});

describe('data isolation between users (IDOR)', () => {
  it('cannot read, overwrite or delete another user record', async () => {
    const a = await registered();
    const b = await registered();
    const id = uuid();
    await push(a.accessToken, change('water_entries', id, water(250)));

    const [overwrite] = await push(b.accessToken, change('water_entries', id, water(1), 1));
    expect(overwrite).toMatchObject({ status: 'rejected', errorCode: 'NOT_FOUND' });
    const [del] = await push(b.accessToken, change('water_entries', id, null, 1, 'delete'));
    expect(del).toMatchObject({ status: 'rejected', errorCode: 'NOT_FOUND' });

    const pullB = await call('/sync/pull?cursor=0', { token: b.accessToken });
    expect(pullB.json.records.some((r: { entityId: string }) => r.entityId === id)).toBe(false);
    const row = await env.DB.prepare('SELECT amount_ml, user_id FROM water_entries WHERE id = ?')
      .bind(id)
      .first<{ amount_ml: number; user_id: string }>();
    expect(row).toEqual({ amount_ml: 250, user_id: a.user.id });
  });

  it('cannot attach records to another user parent record', async () => {
    const a = await registered();
    const b = await registered();
    const sessionId = uuid();
    await push(
      a.accessToken,
      change('workout_sessions', sessionId, {
        programDayId: null,
        name: 'A',
        status: 'active',
        localDate: '2026-11-27',
        startedAt: '2026-11-27T17:00:00.000Z',
        finishedAt: null,
        pausedTotalMs: 0,
        perceivedDifficulty: null,
        bodyweightKg: null,
        notes: null,
      }),
    );
    const [r] = await push(
      b.accessToken,
      change('workout_session_exercises', uuid(), {
        sessionId,
        exerciseId: null,
        userExerciseId: uuid(),
        sortOrder: 0,
        supersetGroup: null,
        repMin: null,
        repMax: null,
        restSec: null,
        notes: null,
      }),
    );
    expect(r!.status).toBe('rejected');
    expect(r!.errorCode).toBe('REFERENCE_NOT_FOUND:sessionId');
  });

  it('ignores any user_id smuggled in the payload', async () => {
    const a = await registered();
    const b = await registered();
    const id = uuid();
    const [r] = await push(
      b.accessToken,
      change('water_entries', id, { ...water(200), userId: a.user.id, user_id: a.user.id }),
    );
    expect(r!.status).toBe('applied');
    const row = await env.DB.prepare('SELECT user_id FROM water_entries WHERE id = ?')
      .bind(id)
      .first<{ user_id: string }>();
    expect(row!.user_id).toBe(b.user.id);
  });
});

describe('account deletion', () => {
  it('requires explicit confirmation and removes all user data', async () => {
    const u = await guest();
    const id = uuid();
    await push(u.accessToken, change('water_entries', id, water(250)));
    expect((await call('/account/delete', { token: u.accessToken, body: {} })).status).toBe(400);
    const r = await call('/account/delete', { token: u.accessToken, body: { confirm: 'DELETE' } });
    expect(r.status).toBe(200);
    expect((await call('/users/me', { token: u.accessToken })).status).toBe(401);
    for (const table of ['users', 'profiles', 'sessions', 'water_entries', 'sync_changes']) {
      const col = table === 'users' ? 'id' : 'user_id';
      const n = await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${col} = ?`)
        .bind(u.user.id)
        .first<{ n: number }>();
      expect(n!.n, table).toBe(0);
    }
  });
});
