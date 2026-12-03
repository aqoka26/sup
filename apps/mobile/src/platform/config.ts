import Constants from 'expo-constants';

const extra = (Constants.expoConfig?.extra ?? {}) as {
  apiUrl?: unknown;
  apiMirrors?: unknown;
  siteUrl?: unknown;
};

export const API_URL: string =
  typeof extra.apiUrl === 'string' && extra.apiUrl.startsWith('https://')
    ? extra.apiUrl
    : 'https://volt-fit-api.aqoka26.workers.dev/api/v1';

/**
 * Зеркала API (ретрансляторы вне Cloudflare) — для сетей, где Cloudflare замедляют или
 * блокируют. Задаются при сборке через EXPO_PUBLIC_API_MIRRORS (адреса через запятую).
 */
export const API_MIRRORS: string[] = Array.isArray(extra.apiMirrors)
  ? extra.apiMirrors.filter((u): u is string => typeof u === 'string' && u.startsWith('https://'))
  : [];

/** Публичный сайт: политика конфиденциальности, условия, поддержка, удаление аккаунта. */
export const SITE_URL: string =
  typeof extra.siteUrl === 'string' && extra.siteUrl.startsWith('https://')
    ? extra.siteUrl.replace(/\/$/, '')
    : 'https://volt-fit-site.aqoka26.workers.dev';

export const SITE_LINKS = {
  privacy: `${SITE_URL}/privacy`,
  terms: `${SITE_URL}/terms`,
  support: `${SITE_URL}/support`,
  deleteAccount: `${SITE_URL}/delete-account`,
} as const;

/** Часовой пояс устройства (IANA), например Europe/Moscow. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
