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
import { addEvent, listEvents, setEventDone } from '../src/core/engagement/planner';
import { refreshEngagement } from '../src/core/engagement/refresh';
import { listMeasurementsSince, saveMeasurement } from '../src/core/progress/measurements';
import {
  deleteAllPhotos,
  downloadPhoto,
  enablePhotoCloud,
  listPhotos,
  addPhoto,
  syncPhotos,
  type PhotoFileStore,
} from '../src/core/progress/photos';
import {
  getRecovery,
  listSupplements,
  logSupplement,
  saveRecovery,
} from '../src/core/progress/recovery';
import { lookupScannedCode, saveUserProduct } from '../src/core/nutrition/barcode';
import { getFoodItem, refreshNutritionCatalog } from '../src/core/nutrition/catalog';
import { listDayEntries, logFood, totalsOf } from '../src/core/nutrition/diary';
import { getExercisesByIds, getProgram, refreshCatalog } from '../src/core/training/catalog';
import {
  completeSet,
  finishWorkout,
  getWorkout,
  plannedFromProgramDay,
  startWorkout,
} from '../src/core/training/workout';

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

  it('downloads the training catalog, runs a program workout offline-first and syncs it', async () => {
    const a = await device();
    await a.session.signInGuest();
    try {
      await a.engine.sync();
      expect(await refreshCatalog(a.db, a.api)).toBe(true);
      // Повторный запрос с той же версией — 304, данные не перекачиваются.
      expect(await refreshCatalog(a.db, a.api)).toBe(false);
      const program = (await getProgram(a.db, 'prog_full_body_beginner'))!;
      const day = program.days[0]!;
      const exercises = await getExercisesByIds(
        a.db,
        day.exercises.map((e) => e.exerciseId),
      );
      expect(exercises.size).toBe(day.exercises.length);
      const id = await startWorkout(a.actions, {
        name: day.name,
        programDayId: day.id,
        planned: plannedFromProgramDay(day, exercises),
        bodyweightKg: 70,
      });
      const w = (await getWorkout(a.db, id))!;
      const first = w.exercises[0]!.sets[0]!;
      await completeSet(a.actions, id, first.id, { weightKg: 16, reps: 10, durationSec: null }, 90);
      await finishWorkout(a.actions, id, { perceivedDifficulty: 6, notes: null });
      await a.engine.sync();
      expect(await a.engine.status()).toMatchObject({ pending: 0, failed: 0, conflicts: 0 });

      const email = `e2e-${randomUUID()}@example.com`;
      const password = `pw-${randomUUID()}`;
      await a.session.registerWithEmail({ email, password });
      const b = await device();
      await b.session.loginWithEmail({ email, password });
      await b.engine.sync();
      const synced = await getWorkout(b.db, id);
      expect(synced).toMatchObject({
        status: 'completed',
        programDayId: day.id,
        perceivedDifficulty: 6,
      });
      expect(synced!.exercises[0]!.sets).toEqual([
        expect.objectContaining({ weightKg: 16, reps: 10, completed: true }),
      ]);
    } finally {
      await a.api.post('/account/delete', { confirm: 'DELETE' }).catch(() => undefined);
    }
  }, 60_000);

  it('nutrition: catalog, real Open Food Facts barcode lookup, diary entries sync to another device', async () => {
    const a = await device();
    await a.session.signInGuest();
    try {
      await a.engine.sync();
      expect(await refreshNutritionCatalog(a.db, a.api)).toBe(true);
      expect(await refreshNutritionCatalog(a.db, a.api)).toBe(false);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(
        new Date(),
      );

      const oats = (await getFoodItem(a.db, { kind: 'product', id: 'p_oats_rolled' }))!;
      await logFood(a.actions, {
        item: oats,
        amount: 60,
        unit: 'g',
        mealTypeId: 'meal-breakfast',
        localDate: today,
      });
      const recipe = (await getFoodItem(a.db, { kind: 'recipe', id: 'rcp_syrniki' }))!;
      await logFood(a.actions, {
        item: recipe,
        amount: 1,
        unit: 'serving',
        mealTypeId: 'meal-dinner',
        localDate: today,
      });

      // Реальный товар из Open Food Facts (Nutella 400 г) через сервер.
      const scanned = await lookupScannedCode(a.db, a.api, '3017620422003', 'ean13');
      const offItem = scanned.kind === 'found' ? scanned.item : null;
      if (offItem) {
        expect(offItem.source).toBe('open_food_facts');
        expect(offItem.per100.calories).toBeGreaterThan(400);
        await logFood(a.actions, {
          item: offItem,
          amount: 15,
          unit: 'g',
          mealTypeId: 'meal-snack',
          localDate: today,
        });
      } else {
        // OFF может временно не отвечать — это допустимый результат, но не «не найдено».
        expect(scanned.kind).toBe('unavailable');
      }

      const pid = await saveUserProduct(a.actions, {
        name: 'E2E батончик',
        brand: null,
        gtin14: null,
        baseUnit: 'g',
        servingSize: 50,
        densityGPerMl: null,
        nutrition: {
          calories: 400,
          proteinG: 20,
          fatG: 15,
          carbsG: 45,
          fiberG: null,
          sugarG: 20,
          saltG: 0.3,
          saturatedFatG: null,
        },
        allergens: ['milk'],
        source: 'user_input',
      });
      const bar = (await getFoodItem(a.db, { kind: 'user_product', id: pid }))!;
      await logFood(a.actions, {
        item: bar,
        amount: 1,
        unit: 'serving',
        mealTypeId: 'meal-snack',
        localDate: today,
      });

      await a.engine.sync();
      expect(await a.engine.status()).toMatchObject({ pending: 0, failed: 0, conflicts: 0 });
      const local = totalsOf(await listDayEntries(a.db, today));

      const email = `e2e-${randomUUID()}@example.com`;
      const password = `pw-${randomUUID()}`;
      await a.session.registerWithEmail({ email, password });
      const b = await device();
      await b.session.loginWithEmail({ email, password });
      await b.engine.sync();
      const remote = await listDayEntries(b.db, today);
      expect(remote).toHaveLength(offItem ? 4 : 3);
      expect(totalsOf(remote).total.calories).toBe(local.total.calories);
      expect(remote.find((e) => e.userProductId === pid)).toMatchObject({ calories: 200 });
    } finally {
      await a.api.post('/account/delete', { confirm: 'DELETE' }).catch(() => undefined);
    }
  }, 90_000);

  it('progress: measurements, recovery, supplements and opt-in body photos sync to another device', async () => {
    const files = (): PhotoFileStore & { map: Map<string, Uint8Array<ArrayBuffer>> } => {
      const map = new Map<string, Uint8Array<ArrayBuffer>>();
      return {
        map,
        async importFile(_src, id) {
          // Минимальный JPEG-заголовок + данные: сервер проверяет сигнатуру файла.
          const b = new Uint8Array(2048);
          b.set([0xff, 0xd8, 0xff, 0xe0]);
          b[100] = 42;
          map.set(`mem://${id}`, b);
          return { uri: `mem://${id}`, size: b.byteLength };
        },
        async write(id, bytes) {
          map.set(`mem://${id}`, new Uint8Array(bytes));
          return { uri: `mem://${id}`, size: bytes.byteLength };
        },
        async read(uri) {
          return map.get(uri)!;
        },
        async remove(uri) {
          map.delete(uri);
        },
      };
    };
    const a = await device();
    await a.session.signInGuest();
    try {
      await a.engine.sync();
      const profile = (await getProfile(a.db))!;
      await saveMeasurement(
        a.actions,
        {
          measuredAt: new Date(),
          note: 'e2e',
          values: [
            { metric: 'weight', side: 'none', value: 77.7, unit: 'kg' },
            { metric: 'biceps', side: 'left', value: 35.5, unit: 'cm' },
            {
              metric: 'body_fat_percent',
              side: 'none',
              value: 17,
              unit: 'percent',
              method: 'calipers',
            },
          ],
        },
        profile.id,
      );
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(
        new Date(),
      );
      await saveRecovery(a.actions, today, {
        sleepMinutes: 455,
        steps: 7777,
        sleepQuality: 4,
        dataSources: ['manual'],
      });
      await logSupplement(a.actions, 'Креатин', '5 г');
      const fa = files();
      await enablePhotoCloud(a.db);
      const photo = await addPhoto(a.db, fa, randomUUID, {
        sourceUri: 'cam://e2e',
        pose: 'front',
        takenAt: new Date(),
        timeZone: 'Europe/Moscow',
        weightKg: 77.7,
      });
      expect((await syncPhotos(a.db, fa, a.api)).uploaded).toBe(1);
      await a.engine.sync();
      expect(await a.engine.status()).toMatchObject({ pending: 0, failed: 0, conflicts: 0 });

      const email = `e2e-${randomUUID()}@example.com`;
      const password = `pw-${randomUUID()}`;
      await a.session.registerWithEmail({ email, password });
      const b = await device();
      await b.session.loginWithEmail({ email, password });
      await b.engine.sync();
      const ms = await listMeasurementsSince(b.db, null);
      expect(ms.find((m) => m.note === 'e2e')?.values).toHaveLength(3);
      expect((await getProfile(b.db))!.currentWeightKg).toBe(77.7);
      expect(await getRecovery(b.db, today)).toMatchObject({ sleepMinutes: 455, steps: 7777 });
      expect((await listSupplements(b.db)).map((x) => x.name)).toEqual(['Креатин']);

      const fb = files();
      await enablePhotoCloud(b.db);
      expect((await syncPhotos(b.db, fb, b.api)).discovered).toBe(1);
      const got = (await downloadPhoto(b.db, fb, b.api, photo.id))!;
      expect(fb.map.get(got.fileUri!)).toEqual(fa.map.get(photo.fileUri!));
      expect(await deleteAllPhotos(b.db, fb, b.api)).toBe(1);
      expect((await b.api.get<{ photos: unknown[] }>('/media/body-photos')).photos).toEqual([]);
      expect(await listPhotos(b.db)).toEqual([]);
    } finally {
      await a.api.post('/account/delete', { confirm: 'DELETE' }).catch(() => undefined);
    }
  }, 90_000);

  it('planner and push registration: calendar events sync to another device', async () => {
    const a = await device();
    await a.session.signInGuest();
    try {
      await a.engine.sync();
      const [id] = await addEvent(a.actions, {
        kind: 'workout',
        title: 'e2e тренировка',
        localDate: '2026-12-10',
        localTime: '19:00',
        durationMin: 60,
        remindBeforeMin: 30,
        programDayId: null,
        notes: null,
      });
      await setEventDone(a.actions, id!, true);
      await a.engine.sync();
      expect(await a.engine.status()).toMatchObject({ pending: 0, failed: 0, conflicts: 0 });
      const sch = {
        listScheduledIds: () => Promise.resolve([]),
        scheduleAt: () => Promise.resolve(),
        cancel: () => Promise.resolve(),
        presentNow: () => Promise.resolve(),
      };
      const token = `ExponentPushToken[e2e${randomUUID().slice(0, 18)}]`;
      await refreshEngagement({
        db: a.db,
        api: a.api,
        timeZone: 'Europe/Moscow',
        now: new Date(),
        scheduler: sch,
        pushToken: () => Promise.resolve(token),
      });
      await a.api.request('DELETE', '/notifications/push-token', { body: { token } });

      const email = `e2e-${randomUUID()}@example.com`;
      const password = `pw-${randomUUID()}`;
      await a.session.registerWithEmail({ email, password });
      const b = await device();
      await b.session.loginWithEmail({ email, password });
      await b.engine.sync();
      const events = await listEvents(b.db, '2026-12-01', '2026-12-31');
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ title: 'e2e тренировка', localTime: '19:00' });
      expect(events[0]!.completedAt).not.toBeNull();
    } finally {
      await a.api.post('/account/delete', { confirm: 'DELETE' }).catch(() => undefined);
    }
  }, 90_000);
});
