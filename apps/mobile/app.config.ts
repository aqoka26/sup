import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Адрес API задаётся при сборке (EAS env или локально): EXPO_PUBLIC_API_URL.
 * Секретов в приложении нет — только публичный адрес сервера.
 */
const DEFAULT_API_URL = 'https://volt-fit-api.aqoka26.workers.dev/api/v1';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'VOLT FIT AI',
  slug: 'volt-fit-ai',
  scheme: 'voltfit',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'dark',
  backgroundColor: '#0D0F12',
  android: {
    package: 'ai.voltfit.app',
    versionCode: 1,
    // Только нужные разрешения: камера — для сканера штрихкодов; уведомления и Health Connect
    // добавятся вместе с функциями.
    permissions: ['USE_BIOMETRIC', 'USE_FINGERPRINT', 'CAMERA'],
    blockedPermissions: ['android.permission.RECORD_AUDIO'],
    adaptiveIcon: { backgroundColor: '#0D0F12' },
  },
  plugins: [
    'expo-router',
    'expo-sqlite',
    'expo-secure-store',
    'expo-font',
    ['expo-splash-screen', { backgroundColor: '#0D0F12', imageWidth: 160 }],
    ['expo-local-authentication', { faceIDPermission: 'Подтверждение входа в VOLT FIT AI' }],
    [
      'expo-camera',
      {
        cameraPermission: 'Камера нужна, чтобы сканировать штрихкоды продуктов',
        recordAudioAndroid: false,
        barcodeScannerEnabled: true,
      },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? DEFAULT_API_URL,
  },
});
