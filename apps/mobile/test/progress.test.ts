import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ApiClient } from '../src/core/api/client';
import { getProfile } from '../src/core/data/queries';
import { loadPersonalRecords, loadSeries } from '../src/core/progress/analytics';
import {
  applyImport,
  buildExport,
  measurementsFromCsv,
  parseCsv,
  parseExportJson,
  previewImport,
  toCsv,
} from '../src/core/progress/export-import';
import {
  autoSyncDays,
  estimateRestingHeartRate,
  importHealthData,
  mealTypeFor,
  mergedSleepMinutes,
  type HealthReader,
} from '../src/core/progress/health-connect';
import {
  deleteMeasurement,
  latestValues,
  listMeasurementsSince,
  MeasurementError,
  saveMeasurement,
} from '../src/core/progress/measurements';
import {
  addPhoto,
  beforeAfter,
  deleteAllPhotos,
  deletePhoto,
  downloadPhoto,
  enablePhotoCloud,
  listPhotos,
  syncPhotos,
  type PhotoFileStore,
} from '../src/core/progress/photos';
import {
  getRecovery,
  listSupplements,
  logSupplement,
  recentSupplements,
  saveRecovery,
} from '../src/core/progress/recovery';
import { seedWorkout, setup } from './fixtures';
import { PROFILE_ID } from './helpers';

describe('антропометрия', () => {
  it('сохраняет все замеры с сторонами и методом, не перезаписывая историю', async () => {
    const { db, ctx } = await setup();
    await saveMeasurement(
      ctx,
      {
        measuredAt: new Date('2026-11-20T06:00:00.000Z'),
        note: ' утро ',
        values: [
          { metric: 'weight', side: 'none', value: 82.04, unit: 'kg' },
          {
            metric: 'body_fat_percent',
            side: 'none',
            value: 18,
            unit: 'percent',
            method: 'calipers',
          },
          { metric: 'biceps', side: 'left', value: 37, unit: 'cm' },
          { metric: 'biceps', side: 'right', value: 37.5, unit: 'cm' },
          { metric: 'waist', side: 'none', value: 84, unit: 'cm', method: 'dexa' },
        ],
      },
      PROFILE_ID,
    );
    await saveMeasurement(
      ctx,
      {
        measuredAt: new Date('2026-11-27T06:00:00.000Z'),
        note: null,
        values: [{ metric: 'weight', side: 'none', value: 81.5, unit: 'kg' }],
      },
      PROFILE_ID,
    );
    const all = await listMeasurementsSince(db, null);
    expect(all).toHaveLength(2);
    expect(all[0]!.note).toBe('утро');
    expect(all[0]!.values.find((v) => v.metric === 'waist')!.method).toBeNull();
    expect(all[0]!.values.find((v) => v.metric === 'body_fat_percent')!.method).toBe('calipers');
    expect((await getProfile(db))!.currentWeightKg).toBe(81.5);

    const latest = latestValues(all);
    expect(latest.get('weight:none')!.value).toBe(81.5);
    expect(latest.get('biceps:right')!.value).toBe(37.5);

    await expect(
      saveMeasurement(ctx, { measuredAt: new Date(), note: null, values: [] }, null),
    ).rejects.toBeInstanceOf(MeasurementError);
    await expect(
      saveMeasurement(
        ctx,
        {
          measuredAt: new Date(),
          note: null,
          values: [{ metric: 'waist', side: 'left', value: 80, unit: 'cm' }],
        },
        null,
      ),
    ).rejects.toBeInstanceOf(MeasurementError);

    await deleteMeasurement(ctx, all[1]!.id);
    expect(await listMeasurementsSince(db, null)).toHaveLength(1);
  });

  it('ряды веса: скользящее среднее и отсутствие нулей в пропусках', async () => {
    const { db, ctx } = await setup();
    for (const [d, w] of [
      ['2026-11-01', 82],
      ['2026-11-03', 81.6],
      ['2026-11-04', 81.4],
    ] as const) {
      await saveMeasurement(
        ctx,
        {
          measuredAt: new Date(`${d}T06:00:00.000Z`),
          note: null,
          values: [{ metric: 'weight', side: 'none', value: w, unit: 'kg' }],
        },
        null,
      );
    }
    const s = await loadSeries(
      db,
      { kind: 'measurement', metric: 'weight', side: 'none' },
      '2026-11-02',
    );
    expect(s.points).toEqual([
      { date: '2026-11-03', value: 81.6 },
      { date: '2026-11-04', value: 81.4 },
    ]);
    expect(s.trend).toEqual([
      { date: '2026-11-03', value: 81.6 },
      { date: '2026-11-04', value: 81.5 },
    ]);
    const empty = await loadSeries(db, { kind: 'daily', metric: 'calories' }, null);
    expect(empty.points).toEqual([]);
  });
});

describe('силовые показатели и тренировочные ряды', () => {
  it('рекорды, тоннаж, подходы и длительность по дням', async () => {
    const { db, ctx } = await setup();
    await seedWorkout(ctx, '2026-11-10', [
      [80, 8],
      [80, 8],
    ]);
    await seedWorkout(ctx, '2026-11-17', [[100, 1]]);
    const prs = await loadPersonalRecords(db);
    expect(prs[0]).toMatchObject({
      exerciseId: 'ex_bench_press',
      actual1Rm: { weightKg: 100, date: '2026-11-17' },
      estimated1Rm: { value: 101.3, reps: 8 },
      workingSets: 3,
    });
    expect((await loadSeries(db, { kind: 'daily', metric: 'tonnage' }, null)).points).toEqual([
      { date: '2026-11-10', value: 1280 },
      { date: '2026-11-17', value: 100 },
    ]);
    expect((await loadSeries(db, { kind: 'daily', metric: 'sets' }, null)).points[0]!.value).toBe(
      2,
    );
    expect(
      (await loadSeries(db, { kind: 'daily', metric: 'workout_minutes' }, null)).points[0]!.value,
    ).toBe(60);
    expect(
      (await loadSeries(db, { kind: 'e1rm', exerciseId: 'ex_bench_press' }, null)).points,
    ).toEqual([
      { date: '2026-11-10', value: 101.3 },
      { date: '2026-11-17', value: 100 },
    ]);
  });
});

describe('восстановление и добавки', () => {
  it('одна запись на день, частичное обновление не стирает поля', async () => {
    const { db, ctx } = await setup();
    const id1 = await saveRecovery(ctx, '2026-11-27', {
      sleepMinutes: 420,
      sleepQuality: 4,
      dataSources: ['manual'],
    });
    const id2 = await saveRecovery(ctx, '2026-11-27', { fatigue: 2, steps: 8000 });
    expect(id2).toBe(id1);
    const r = (await getRecovery(db, '2026-11-27'))!;
    expect(r).toMatchObject({
      sleepMinutes: 420,
      sleepQuality: 4,
      fatigue: 2,
      steps: 8000,
      stress: null,
    });
    expect(r.dataSources).toEqual(['manual']);
    const outbox = await db.all<{ entity: string }>(
      "SELECT entity FROM outbox WHERE entity = 'recovery_entries'",
    );
    expect(outbox.length).toBeGreaterThan(0);
    expect((await loadSeries(db, { kind: 'daily', metric: 'sleep_hours' }, null)).points).toEqual([
      { date: '2026-11-27', value: 7 },
    ]);
  });

  it('журнал добавок и быстрый повтор', async () => {
    const { db, ctx, clock } = await setup();
    await logSupplement(ctx, 'Креатин', '3 г');
    clock.advance(3600_000);
    await logSupplement(ctx, 'Креатин', '5 г');
    await logSupplement(ctx, 'Витамин D', null);
    expect(await listSupplements(db)).toHaveLength(3);
    const recent = await recentSupplements(db);
    expect(recent).toContainEqual({ name: 'Креатин', dosage: '5 г' });
    expect(recent).toHaveLength(2);
  });
});

describe('Health Connect', () => {
  const reader = (over: Partial<HealthReader> = {}): HealthReader => ({
    steps: async () => ({ count: 9500, origins: ['com.google.android.apps.fitness'] }),
    sleepSessions: async () => [
      // Телефон и часы записали пересекающийся сон — считается один раз.
      {
        id: 's1',
        startTime: '2026-11-26T20:00:00.000Z',
        endTime: '2026-11-27T03:30:00.000Z',
        origin: 'com.sec.android.app.shealth',
      },
      {
        id: 's2',
        startTime: '2026-11-26T21:00:00.000Z',
        endTime: '2026-11-27T04:00:00.000Z',
        origin: 'com.google.android.apps.fitness',
      },
    ],
    restingHeartRate: async () => [
      {
        id: 'h1',
        time: '2026-11-27T05:00:00.000Z',
        bpm: 57,
        origin: 'com.sec.android.app.shealth',
      },
    ],
    weights: async () => [
      { id: 'w1', time: '2026-11-27T05:10:00.000Z', kg: 80.96, origin: 'com.withings.wiscale2' },
    ],
    ...over,
  });

  it('объединяет пересекающийся сон', () => {
    expect(
      mergedSleepMinutes([
        { startTime: '2026-11-26T20:00:00Z', endTime: '2026-11-27T03:30:00Z' },
        { startTime: '2026-11-26T21:00:00Z', endTime: '2026-11-27T04:00:00Z' },
        { startTime: '2026-11-27T10:00:00Z', endTime: '2026-11-27T10:30:00Z' },
      ]),
    ).toBe(510);
  });

  it('импортирует выбранные типы с источником, без дублей и без перезаписи ручных данных', async () => {
    const { db, ctx } = await setup();
    await saveRecovery(ctx, '2026-11-26', { steps: 1234, dataSources: ['manual'] });
    const r = await importHealthData(
      ctx,
      reader(),
      ['steps', 'sleep', 'resting_heart_rate', 'weight'],
      2,
      PROFILE_ID,
    );
    expect(r).toMatchObject({ stepsDays: 1, weights: 1 });
    const today = (await getRecovery(db, '2026-11-27'))!;
    expect(today).toMatchObject({ steps: 9500, sleepMinutes: 480, restingHeartRate: 57 });
    expect(today.dataSources).toContain('health_connect:com.google.android.apps.fitness');
    expect(today.dataSources).toContain('health_connect:com.sec.android.app.shealth');
    // Ручные шаги за вчера не перезаписаны.
    expect((await getRecovery(db, '2026-11-26'))!.steps).toBe(1234);
    expect((await getProfile(db))!.currentWeightKg).toBe(81);

    // Повторный импорт: вес не дублируется, день пересчитывается.
    const again = await importHealthData(
      ctx,
      reader({ steps: async () => ({ count: 10200, origins: [] }) }),
      ['steps', 'weight'],
      1,
      PROFILE_ID,
    );
    expect(again.weights).toBe(0);
    expect((await getRecovery(db, '2026-11-27'))!.steps).toBe(10200);
    const ms = await listMeasurementsSince(db, null);
    expect(ms.filter((m) => m.source === 'health_connect')).toHaveLength(1);
  });

  it('импортирует воду, еду и % жира без дублей; сбой одного типа не мешает остальным', async () => {
    const { db, ctx } = await setup();
    const full = reader({
      sleepSessions: async () => {
        throw new Error('java.lang.SecurityException: Caller does not have permission');
      },
      hydration: async () => [
        { id: 'hy1', time: '2026-11-27T06:00:00.000Z', ml: 250, origin: 'com.water' },
      ],
      nutrition: async () => [
        {
          id: 'n1',
          time: '2026-11-27T09:30:00.000Z',
          name: 'Гречка с курицей',
          mealType: 0,
          kcal: 420.4,
          proteinG: 35.26,
          fatG: 9,
          carbsG: 48,
          fiberG: null,
          sugarG: null,
          saturatedFatG: null,
          sodiumG: 0.4,
          origin: 'com.myfitnesspal',
        },
        {
          id: 'n2',
          time: '2026-11-27T10:00:00.000Z',
          name: 'Пустая запись',
          mealType: 4,
          kcal: null,
          proteinG: null,
          fatG: null,
          carbsG: null,
          fiberG: null,
          sugarG: null,
          saturatedFatG: null,
          sodiumG: null,
          origin: null,
        },
      ],
      bodyFat: async () => [
        { id: 'bf1', time: '2026-11-27T05:10:00.000Z', percent: 18.25, origin: 'com.withings' },
      ],
    });
    const types = ['steps', 'sleep', 'hydration', 'nutrition', 'body_fat'] as const;
    const r = await importHealthData(ctx, full, types, 1, PROFILE_ID);
    expect(r).toMatchObject({ stepsDays: 1, waterEntries: 1, meals: 1, bodyFat: 1 });
    expect(r.errors).toEqual([{ type: 'sleep', message: 'нет разрешения' }]);
    const food = await db.all<{
      name: string;
      meal_type_id: string;
      calories: number;
      salt_g: number;
    }>('SELECT name, meal_type_id, calories, salt_g FROM food_entries WHERE deleted_at IS NULL');
    // 09:30 UTC = 12:30 по Москве → обед.
    expect(food).toEqual([
      { name: 'Гречка с курицей', meal_type_id: 'meal-lunch', calories: 420, salt_g: 1 },
    ]);
    const water = await db.all<{ amount_ml: number }>('SELECT amount_ml FROM water_entries');
    expect(water).toEqual([{ amount_ml: 250 }]);

    const again = await importHealthData(ctx, full, types, 1, PROFILE_ID);
    expect(again).toMatchObject({ waterEntries: 0, meals: 0, bodyFat: 0 });
  });

  it('оценивает пульс покоя по отсчётам часов, если нет RestingHeartRate', async () => {
    expect(estimateRestingHeartRate([{ bpm: 60 }])).toBeNull();
    const samples = Array.from({ length: 100 }, (_, i) => ({ bpm: 50 + i }));
    expect(estimateRestingHeartRate(samples)).toBe(60);
    const { db, ctx } = await setup();
    await importHealthData(
      ctx,
      reader({
        restingHeartRate: async () => [],
        heartRateSamples: async () =>
          samples.map((x, i) => ({ time: `2026-11-27T0${i % 9}:00:00.000Z`, ...x })),
      }),
      ['heart_rate'],
      1,
      null,
    );
    const day = (await getRecovery(db, '2026-11-27'))!;
    expect(day.restingHeartRate).toBe(60);
    expect(day.dataSources).toContain('health_connect:heart_rate_estimate');
  });

  it('приём пищи и глубина автосинхронизации', () => {
    expect(mealTypeFor(1, 20)).toBe('meal-breakfast');
    expect(mealTypeFor(0, 8)).toBe('meal-breakfast');
    expect(mealTypeFor(0, 23)).toBe('meal-snack');
    const now = new Date('2026-11-27T12:00:00Z');
    expect(autoSyncDays(null, now)).toBe(30);
    expect(autoSyncDays('2026-11-27T11:00:00Z', now)).toBe(2);
    expect(autoSyncDays('2026-11-20T12:00:00Z', now)).toBe(8);
    expect(autoSyncDays('2026-01-01T00:00:00Z', now)).toBe(30);
  });

  it('читает только выбранные типы', async () => {
    const { db, ctx } = await setup();
    let readSleep = false;
    await importHealthData(
      ctx,
      reader({ sleepSessions: async () => ((readSleep = true), []) }),
      ['steps'],
      1,
      null,
    );
    expect(readSleep).toBe(false);
    expect((await getRecovery(db, '2026-11-27'))!.sleepMinutes).toBeNull();
  });
});

function memoryFiles(): PhotoFileStore & { files: Map<string, Uint8Array<ArrayBuffer>> } {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  return {
    files,
    async importFile(src, id) {
      const bytes = new Uint8Array([0xff, 0xd8, 0xff, ...new TextEncoder().encode(src)]);
      files.set(`mem://${id}.jpg`, bytes);
      return { uri: `mem://${id}.jpg`, size: bytes.byteLength };
    },
    async write(id, bytes) {
      files.set(`mem://${id}.jpg`, new Uint8Array(bytes));
      return { uri: `mem://${id}.jpg`, size: bytes.byteLength };
    },
    async read(uri) {
      const b = files.get(uri);
      if (!b) throw new Error('missing');
      return b;
    },
    async remove(uri) {
      files.delete(uri);
    },
  };
}

function photoApi() {
  const remote = new Map<string, { meta: Record<string, unknown>; bytes: Uint8Array }>();
  const calls: string[] = [];
  const api = new ApiClient({
    baseUrl: 'https://api.test/api/v1',
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url.pathname}`);
      const m = /\/media\/body-photos(?:\/([^/]+))?(\/file)?$/.exec(url.pathname);
      if (!m) return new Response('{}', { status: 404 });
      const [, id, file] = m;
      if (method === 'PUT' && id) {
        const meta = { id, ...Object.fromEntries(url.searchParams) };
        remote.set(id, { meta, bytes: init!.body as Uint8Array });
        return Response.json({ photo: meta });
      }
      if (method === 'GET' && !id) {
        return Response.json({
          photos: [...remote.values()].map((r) => ({
            ...r.meta,
            weightKg: r.meta.weightKg ? Number(r.meta.weightKg) : null,
            sizeBytes: r.bytes.byteLength,
          })),
        });
      }
      if (method === 'GET' && id && file) {
        const r = remote.get(id);
        return r
          ? new Response(r.bytes as BodyInit, { headers: { 'Content-Type': 'image/jpeg' } })
          : Response.json({ error: { code: 'NOT_FOUND' } }, { status: 404 });
      }
      if (method === 'DELETE') {
        if (id) remote.delete(id);
        else remote.clear();
        return id ? new Response(null, { status: 204 }) : Response.json({ deleted: 1 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch,
  });
  api.setTokenSource({ getAccessToken: async () => 't', forceRefresh: async () => null });
  return { api, remote, calls };
}

describe('фото прогресса', () => {
  it('по умолчанию только на устройстве; облако — после включения; полное удаление', async () => {
    const { db } = await setup();
    const files = memoryFiles();
    const { api, remote, calls } = photoApi();
    const add = (pose: 'front' | 'side', at: string, w: number | null) =>
      addPhoto(db, files, randomUUID, {
        sourceUri: `cam://${at}`,
        pose,
        takenAt: new Date(at),
        timeZone: 'UTC',
        weightKg: w,
      });

    const a = await add('front', '2026-10-01T08:00:00.000Z', 84);
    expect(a.cloudStatus).toBe('local');
    expect(await syncPhotos(db, files, api)).toEqual({ uploaded: 0, discovered: 0, failed: 0 });
    expect(calls).toEqual([]);

    await enablePhotoCloud(db);
    const b = await add('front', '2026-11-27T08:00:00.000Z', 81);
    await add('side', '2026-11-27T08:01:00.000Z', null);
    expect(b.cloudStatus).toBe('pending');
    expect((await syncPhotos(db, files, api)).uploaded).toBe(3);
    expect(remote.size).toBe(3);
    expect(remote.get(b.id)!.meta).toMatchObject({
      pose: 'front',
      localDate: '2026-11-27',
      weightKg: '81',
    });

    const pair = beforeAfter(await listPhotos(db), 'front')!;
    expect(pair.map((p) => p.id)).toEqual([a.id, b.id]);
    expect(beforeAfter(await listPhotos(db), 'back')).toBeNull();

    await deletePhoto(db, files, api, a.id);
    expect(remote.has(a.id)).toBe(false);
    expect(files.files.has(a.fileUri!)).toBe(false);

    expect(await deleteAllPhotos(db, files, api)).toBe(2);
    expect(remote.size).toBe(0);
    expect(files.files.size).toBe(0);
    expect(await listPhotos(db)).toEqual([]);
  });

  it('второе устройство видит облачные фото и скачивает их по требованию', async () => {
    const one = await setup();
    const two = await setup();
    const { api } = photoApi();
    const f1 = memoryFiles();
    const f2 = memoryFiles();
    await enablePhotoCloud(one.db);
    const p = await addPhoto(one.db, f1, randomUUID, {
      sourceUri: 'cam://x',
      pose: 'back',
      takenAt: new Date('2026-11-27T08:00:00Z'),
      timeZone: 'UTC',
      weightKg: null,
    });
    await syncPhotos(one.db, f1, api);

    await enablePhotoCloud(two.db);
    expect((await syncPhotos(two.db, f2, api)).discovered).toBe(1);
    const remoteOnly = (await listPhotos(two.db))[0]!;
    expect(remoteOnly).toMatchObject({ id: p.id, cloudStatus: 'remote', fileUri: null });
    const got = (await downloadPhoto(two.db, f2, api, p.id))!;
    expect(got.cloudStatus).toBe('synced');
    expect(f2.files.get(got.fileUri!)).toEqual(f1.files.get(p.fileUri!));
  });
});

describe('экспорт и импорт', () => {
  it('JSON: экспорт → импорт на другом устройстве, повторный импорт без дублей', async () => {
    const src = await setup();
    await saveMeasurement(
      src.ctx,
      {
        measuredAt: new Date('2026-11-20T06:00:00.000Z'),
        note: null,
        values: [{ metric: 'weight', side: 'none', value: 82, unit: 'kg' }],
      },
      null,
    );
    await seedWorkout(src.ctx, '2026-11-10', [[60, 10]]);
    await saveRecovery(src.ctx, '2026-11-20', { sleepMinutes: 400 });
    await logSupplement(src.ctx, 'Креатин', '5 г');
    const file = await buildExport(
      src.db,
      ['workouts', 'measurements', 'recovery', 'nutrition'],
      new Date(),
    );
    const text = JSON.stringify(file);

    const dst = await setup();
    const parsed = parseExportJson(text);
    const preview = await previewImport(dst.db, parsed.data, randomUUID);
    expect(preview.added).toMatchObject({
      body_measurements: 1,
      workout_sessions: 1,
      workout_session_exercises: 1,
      workout_sets: 1,
      recovery_entries: 1,
      supplement_entries: 1,
    });
    expect(preview.invalid).toBe(0);
    await applyImport(dst.ctx, preview);
    const ms = await listMeasurementsSince(dst.db, null);
    expect(ms[0]!.source).toBe('import');
    // Новые id: записи не совпадают с исходным аккаунтом.
    expect(ms[0]!.id).not.toBe(file.data.body_measurements![0]!.id);
    expect((await loadPersonalRecords(dst.db))[0]!.estimated1Rm?.value).toBe(80);

    const again = await previewImport(dst.db, parsed.data, randomUUID);
    expect(again.plan).toHaveLength(0);
    expect(again.duplicates).toBe(4);
  });

  it('проверка формата и некорректных записей', async () => {
    const { db } = await setup();
    expect(() => parseExportJson('not json')).toThrow('не является JSON');
    expect(() => parseExportJson('{"format":"other"}')).toThrow('не файл экспорта');
    expect(() => parseExportJson('{"format":"volt-fit-export","version":99,"data":{}}')).toThrow(
      'более новой',
    );
    const p = await previewImport(
      db,
      {
        body_measurements: [
          {
            id: 'x',
            localDate: '2026-11-20',
            measuredAt: '2026-11-20T06:00:00.000Z',
            note: null,
            values: [{ metric: 'weight', side: 'none', value: -5, unit: 'kg' }],
          },
        ],
      },
      randomUUID,
    );
    expect(p.invalid).toBe(1);
    expect(p.plan).toHaveLength(0);
  });

  it('CSV: экспорт замеров и импорт из CSV (наш формат и «дата;вес»)', async () => {
    const { db, ctx } = await setup();
    await saveMeasurement(
      ctx,
      {
        measuredAt: new Date('2026-11-20T06:00:00.000Z'),
        note: 'после; сна',
        values: [
          { metric: 'weight', side: 'none', value: 82.5, unit: 'kg' },
          { metric: 'calf', side: 'left', value: 38, unit: 'cm' },
        ],
      },
      null,
    );
    const csv = toCsv(await buildExport(db, ['measurements'], new Date()), 'measurements');
    expect(csv.startsWith('\uFEFFdate;measured_at;metric')).toBe(true);
    expect(csv).toContain('82,5');
    expect(csv).toContain('"после; сна"');
    expect(parseCsv(csv)[1]![7]).toBe('после; сна');

    const ours = measurementsFromCsv(csv);
    expect(ours.errors).toEqual([]);
    expect(ours.records).toHaveLength(1);
    expect(
      (await previewImport(db, { body_measurements: ours.records }, randomUUID)).duplicates,
    ).toBe(1);

    const simple = measurementsFromCsv('Дата,Вес\n01.11.2026,"83,2"\n02.11.2026,83\nплохо,1\n');
    expect(simple.records).toHaveLength(2);
    expect(simple.errors).toEqual(['Строка 4: неверная дата']);
    const prev = await previewImport(db, { body_measurements: simple.records }, randomUUID);
    expect(prev.added.body_measurements).toBe(2);
    expect(measurementsFromCsv('a;b\n1;2').errors[0]).toContain('Не найдены колонки');
  });
});
