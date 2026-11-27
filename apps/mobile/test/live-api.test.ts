/**
 * Сквозная проверка клиента с настоящим API. Запускается только при заданном
 * VOLT_E2E_API_URL (например, https://volt-fit-api.aqoka26.workers.dev/api/v1);
 * в обычном `pnpm test` пропускается. Созданный тестовый аккаунт удаляется в конце.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ApiClient } from '../src/core/api/client';
import { SessionManager, type SecureKeyValue } from '../src/core/auth/session';
import { addWater } from '../src/core/data/actions';
import { completeOnboarding, planFromAnswers } from '../src/core/data/onboarding';
import { getActiveGoal, getProfile, listWaterForDay } from '../src/core/data/queries';
import { migrateLocalDatabase } from '../src/core/db/migrate';
import { SyncEngine } from '../src/core/sync/engine';
import { LocalStore } from '../src/core/sync/store';
import { apiSyncTransport } from '../src/core/sync/transport';
import { openNodeDatabase } from './node-db';

const API_URL = process.env.VOLT_E2E_API_URL;

class MemoryStore implements SecureKeyValue {
  map = new Map<string, string>();
  async get(k: string) {
    return this.map.get(k) ?? null;
  }
  async set(k: string, v: string) {
    this.map.set(k, v);
  }
  async delete(k: string) {
    this.map.delete(k);
  }
}

async function device() {
  const api = new ApiClient({ baseUrl: API_URL! });
  const session = new SessionManager(api, new MemoryStore(), {
    platform: 'android',
    deviceName: 'e2e',
  });
  const db = openNodeDatabase();
  await migrateLocalDatabase(db);
  const store = new LocalStore({ db, newId: randomUUID });
  const engine = new SyncEngine({
    db,
    newId: randomUUID,
    transport: apiSyncTransport(api),
    bus: store.bus,
  });
  const actions = { store, newId: randomUUID, now: () => new Date(), timeZone: 'Europe/Moscow' };
  return { api, session, db, store, engine, actions };
}

describe.skipIf(!API_URL)('live API', () => {
  it('guest → onboarding → offline-first writes → register → second device sees the data', async () => {
    const a = await device();
    await a.session.signInGuest();
    await a.engine.sync();
    const profile = await getProfile(a.db);
    expect(profile).not.toBeNull();

    const answers = {
      displayName: 'E2E',
      birthDate: '1990-01-15',
      sex: 'female' as const,
      heightCm: 168,
      weightKg: 64,
      targetWeightKg: 60,
      activity: 'light' as const,
      experience: 'beginner' as const,
      goal: 'fat_loss' as const,
      location: 'home' as const,
      equipment: ['Гантели'],
      daysPerWeek: 3,
      sessionDurationMin: 45,
      foodPreferences: [],
      allergies: [],
      dietaryRestrictions: [],
      injuries: [],
      sleepTargetHours: 8,
      unitSystem: 'metric' as const,
      deficitContraindicated: false,
    };
    const plan = planFromAnswers(answers, new Date().toISOString().slice(0, 10));
    const { goalId } = await completeOnboarding(
      a.actions,
      profile!.id,
      answers,
      plan.targets,
      plan,
    );
    await addWater(a.actions, 250);
    await addWater(a.actions, 500);
    await a.engine.sync();
    expect(await a.engine.status()).toMatchObject({ pending: 0, failed: 0, conflicts: 0 });

    const email = `e2e-${randomUUID()}@example.com`;
    const password = `pw-${randomUUID()}`;
    const registered = await a.session.registerWithEmail({ email, password });
    expect(registered.user).toMatchObject({ isGuest: false, id: a.session.current!.user.id });

    const b = await device();
    try {
      await b.session.loginWithEmail({ email, password });
      await b.engine.sync();
      expect(await getProfile(b.db)).toMatchObject({ displayName: 'E2E', currentWeightKg: 64 });
      expect(await getActiveGoal(b.db)).toMatchObject({
        id: goalId,
        calories: plan.targets.calories,
      });
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(
        new Date(),
      );
      expect((await listWaterForDay(b.db, today)).map((w) => w.amountMl).sort()).toEqual([
        250, 500,
      ]);

      // Одновременная правка профиля на двух устройствах → ручной конфликт на втором.
      await a.store.patch('profiles', profile!.id, { displayName: 'Phone A' });
      await b.store.patch('profiles', profile!.id, { displayName: 'Phone B' });
      await a.engine.sync();
      await b.engine.sync();
      const conflicts = await b.engine.listConflicts();
      expect(conflicts).toHaveLength(1);
      await b.engine.resolveConflict(conflicts[0]!.id, 'local');
      await b.engine.sync();
      await a.engine.sync();
      expect(await getProfile(a.db)).toMatchObject({ displayName: 'Phone B' });
    } finally {
      await b.api.post('/account/delete', { confirm: 'DELETE' });
    }
  }, 60_000);
});
