import Constants from 'expo-constants';

const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: unknown };

export const API_URL: string =
  typeof extra.apiUrl === 'string' && extra.apiUrl.startsWith('https://')
    ? extra.apiUrl
    : 'https://volt-fit-api.aqoka26.workers.dev/api/v1';

/** Часовой пояс устройства (IANA), например Europe/Moscow. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
