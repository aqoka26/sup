import { Platform } from 'react-native';
import {
  aggregateRecord,
  getGrantedPermissions,
  getSdkStatus,
  initialize,
  openHealthConnectSettings,
  readRecords,
  requestPermission,
  revokeAllPermissions,
  SdkAvailabilityStatus,
  type Permission,
} from 'react-native-health-connect';
import type { ActionContext } from '../data/actions';
import { getSetting } from '../training/workout';
import {
  autoSyncDays,
  getEnabledHealthTypes,
  HC_AUTO_INTERVAL_MS,
  HC_LAST_IMPORT_KEY,
  importHealthData,
  type HealthImportResult,
  type HealthReader,
  type HealthType,
} from './health-connect';

/**
 * Связка с Android Health Connect (react-native-health-connect). Работает только в нативной
 * сборке приложения (APK/AAB или development build), не в Expo Go.
 */
const RECORD_TYPE: Record<HealthType, Permission['recordType']> = {
  steps: 'Steps',
  sleep: 'SleepSession',
  resting_heart_rate: 'RestingHeartRate',
  heart_rate: 'HeartRate',
  weight: 'Weight',
  body_fat: 'BodyFat',
  hydration: 'Hydration',
  nutrition: 'Nutrition',
};

export type HealthAvailability = 'available' | 'needs_update' | 'unavailable';

export async function healthConnectAvailability(): Promise<HealthAvailability> {
  if (Platform.OS !== 'android') return 'unavailable';
  try {
    const status = await getSdkStatus();
    if (status === SdkAvailabilityStatus.SDK_AVAILABLE) return 'available';
    if (status === SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED)
      return 'needs_update';
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}

async function ensureInit(): Promise<void> {
  if (!(await initialize())) throw new Error('Health Connect недоступен на этом устройстве');
}

/** Запрос разрешений только на чтение выбранных типов. Возвращает реально выданные типы. */
export async function requestHealthPermissions(
  types: readonly HealthType[],
): Promise<HealthType[]> {
  await ensureInit();
  const granted = await requestPermission(
    types.map((t) => ({ accessType: 'read' as const, recordType: RECORD_TYPE[t] })),
  );
  return grantedTypes(granted);
}

function grantedTypes(
  perms: readonly { accessType?: string; recordType?: string }[],
): HealthType[] {
  return (Object.keys(RECORD_TYPE) as HealthType[]).filter((t) =>
    perms.some((p) => p.accessType === 'read' && p.recordType === RECORD_TYPE[t]),
  );
}

export async function currentHealthPermissions(): Promise<HealthType[]> {
  await ensureInit();
  return grantedTypes(await getGrantedPermissions());
}

/** Отзыв всех разрешений приложения в Health Connect. */
export async function revokeHealthPermissions(): Promise<void> {
  await ensureInit();
  await revokeAllPermissions();
}

export function openHealthSettings(): void {
  openHealthConnectSettings();
}

const between = (startTime: string, endTime: string) => ({
  timeRangeFilter: { operator: 'between' as const, startTime, endTime },
});

/** Все страницы результата (Health Connect отдаёт до 1000 записей за запрос). */
async function readAll<T extends Parameters<typeof readRecords>[0]>(
  type: T,
  startTime: string,
  endTime: string,
  maxPages = 20,
) {
  const out: Awaited<ReturnType<typeof readRecords<T>>>['records'] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const r = await readRecords(type, {
      ...between(startTime, endTime),
      pageSize: 1000,
      pageToken,
    });
    out.push(...r.records);
    pageToken = r.pageToken || undefined;
    if (!pageToken) break;
  }
  return out;
}

const grams = (m: { inGrams: number } | undefined) => (m ? m.inGrams : null);

export const nativeHealthReader: HealthReader = {
  async steps(startTime, endTime) {
    const r = await aggregateRecord({ recordType: 'Steps', ...between(startTime, endTime) });
    return { count: r.COUNT_TOTAL ?? 0, origins: r.dataOrigins ?? [] };
  },
  async sleepSessions(startTime, endTime) {
    const records = await readAll('SleepSession', startTime, endTime);
    return records.map((r) => ({
      id: r.metadata?.id ?? `${r.startTime}-${r.endTime}`,
      startTime: r.startTime,
      endTime: r.endTime,
      origin: r.metadata?.dataOrigin ?? null,
    }));
  },
  async restingHeartRate(startTime, endTime) {
    const records = await readAll('RestingHeartRate', startTime, endTime);
    return records.map((r) => ({
      id: r.metadata?.id ?? r.time,
      time: r.time,
      bpm: r.beatsPerMinute,
      origin: r.metadata?.dataOrigin ?? null,
    }));
  },
  async weights(startTime, endTime) {
    const records = await readAll('Weight', startTime, endTime);
    return records.map((r) => ({
      id: r.metadata?.id ?? r.time,
      time: r.time,
      kg: r.weight.inKilograms,
      origin: r.metadata?.dataOrigin ?? null,
    }));
  },
  async heartRateSamples(startTime, endTime) {
    const records = await readAll('HeartRate', startTime, endTime);
    return records.flatMap((r) => r.samples.map((x) => ({ time: x.time, bpm: x.beatsPerMinute })));
  },
  async bodyFat(startTime, endTime) {
    const records = await readAll('BodyFat', startTime, endTime);
    return records.map((r) => ({
      id: r.metadata?.id ?? r.time,
      time: r.time,
      percent: r.percentage,
      origin: r.metadata?.dataOrigin ?? null,
    }));
  },
  async hydration(startTime, endTime) {
    const records = await readAll('Hydration', startTime, endTime);
    return records.map((r) => ({
      id: r.metadata?.id ?? `${r.startTime}-${r.endTime}`,
      time: r.startTime,
      ml: r.volume.inMilliliters,
      origin: r.metadata?.dataOrigin ?? null,
    }));
  },
  async nutrition(startTime, endTime) {
    const records = await readAll('Nutrition', startTime, endTime);
    return records.map((r) => ({
      id: r.metadata?.id ?? `${r.startTime}-${r.name ?? ''}`,
      time: r.startTime,
      name: r.name ?? null,
      mealType: r.mealType,
      kcal: r.energy ? r.energy.inKilocalories : null,
      proteinG: grams(r.protein),
      fatG: grams(r.totalFat),
      carbsG: grams(r.totalCarbohydrate),
      fiberG: grams(r.dietaryFiber),
      sugarG: grams(r.sugar),
      saturatedFatG: grams(r.saturatedFat),
      sodiumG: grams(r.sodium),
      origin: r.metadata?.dataOrigin ?? null,
    }));
  },
};

let autoRunning = false;

/**
 * Автоматическая синхронизация: при запуске и возврате в приложение, не чаще раза в
 * 15 минут. Читаются только включённые и разрешённые типы. Ошибки не всплывают —
 * их видно на экране Health Connect при ручном обновлении.
 */
export async function autoSyncHealth(
  ctx: ActionContext,
  profileId: string | null,
): Promise<HealthImportResult | null> {
  if (autoRunning || Platform.OS !== 'android') return null;
  autoRunning = true;
  try {
    const db = ctx.store.db;
    const enabled = await getEnabledHealthTypes(db);
    if (!enabled.length) return null;
    const last = await getSetting(db, HC_LAST_IMPORT_KEY);
    const now = ctx.now();
    if (last && now.getTime() - Date.parse(last) < HC_AUTO_INTERVAL_MS) return null;
    if ((await healthConnectAvailability()) !== 'available') return null;
    const granted = await currentHealthPermissions();
    const types = enabled.filter((t) => granted.includes(t));
    if (!types.length) return null;
    return await importHealthData(
      ctx,
      nativeHealthReader,
      types,
      autoSyncDays(last, now),
      profileId,
    );
  } catch {
    return null;
  } finally {
    autoRunning = false;
  }
}
