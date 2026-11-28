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
import type { HealthReader, HealthType } from './health-connect';

/**
 * Связка с Android Health Connect (react-native-health-connect). Работает только в нативной
 * сборке приложения (APK/AAB или development build), не в Expo Go.
 */
const RECORD_TYPE: Record<HealthType, Permission['recordType']> = {
  steps: 'Steps',
  sleep: 'SleepSession',
  resting_heart_rate: 'RestingHeartRate',
  weight: 'Weight',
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

export const nativeHealthReader: HealthReader = {
  async steps(startTime, endTime) {
    const r = await aggregateRecord({ recordType: 'Steps', ...between(startTime, endTime) });
    return { count: r.COUNT_TOTAL ?? 0, origins: r.dataOrigins ?? [] };
  },
  async sleepSessions(startTime, endTime) {
    const { records } = await readRecords('SleepSession', between(startTime, endTime));
    return records.map((r) => ({
      id: r.metadata?.id ?? `${r.startTime}-${r.endTime}`,
      startTime: r.startTime,
      endTime: r.endTime,
      origin: r.metadata?.dataOrigin ?? null,
    }));
  },
  async restingHeartRate(startTime, endTime) {
    const { records } = await readRecords('RestingHeartRate', between(startTime, endTime));
    return records.map((r) => ({
      id: r.metadata?.id ?? r.time,
      time: r.time,
      bpm: r.beatsPerMinute,
      origin: r.metadata?.dataOrigin ?? null,
    }));
  },
  async weights(startTime, endTime) {
    const { records } = await readRecords('Weight', between(startTime, endTime));
    return records.map((r) => ({
      id: r.metadata?.id ?? r.time,
      time: r.time,
      kg: r.weight.inKilograms,
      origin: r.metadata?.dataOrigin ?? null,
    }));
  },
};
