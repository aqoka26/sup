import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Адрес API задаётся при сборке (EAS env или локально): EXPO_PUBLIC_API_URL.
 * Секретов в приложении нет — только публичный адрес сервера.
 */
const DEFAULT_API_URL = 'https://volt-fit-api.aqoka26.workers.dev/api/v1';
const DEFAULT_SITE_URL = 'https://volt-fit-site.aqoka26.workers.dev';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'VOLT FIT AI',
  slug: 'volt-fit-ai',
  scheme: 'voltfit',
  version: '0.1.0',
  orientation: 'portrait',
  // Иконки генерируются из векторного знака: node scripts/generate-icons.mjs
  icon: './assets/icon.png',
  userInterfaceStyle: 'dark',
  backgroundColor: '#0D0F12',
  android: {
    package: 'ai.voltfit.app',
    // Номер сборки: в CI задаётся ANDROID_VERSION_CODE (номер запуска), локально — 1.
    versionCode: Number(process.env.ANDROID_VERSION_CODE ?? '1'),
    // Только нужные разрешения: камера — сканер штрихкодов и фото прогресса; Health Connect —
    // только чтение шагов, сна, пульса, веса, % жира, воды и питания (запрашиваются в приложении по выбору).
    // Уведомления — для напоминаний (Android 13+ спрашивает разрешение в приложении).
    permissions: [
      'POST_NOTIFICATIONS',
      'USE_BIOMETRIC',
      'USE_FINGERPRINT',
      'CAMERA',
      // Микрофон — только для голосовых команд по нажатию кнопки; запись не хранится.
      'RECORD_AUDIO',
      'android.permission.health.READ_STEPS',
      'android.permission.health.READ_SLEEP',
      'android.permission.health.READ_RESTING_HEART_RATE',
      'android.permission.health.READ_WEIGHT',
      'android.permission.health.READ_HEART_RATE',
      'android.permission.health.READ_BODY_FAT',
      'android.permission.health.READ_HYDRATION',
      'android.permission.health.READ_NUTRITION',
    ],
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      monochromeImage: './assets/adaptive-monochrome.png',
      backgroundColor: '#0D0F12',
    },
  },
  plugins: [
    'expo-router',
    'expo-sqlite',
    'expo-secure-store',
    'expo-font',
    [
      'expo-splash-screen',
      { image: './assets/splash-icon.png', backgroundColor: '#0D0F12', imageWidth: 160 },
    ],
    ['expo-local-authentication', { faceIDPermission: 'Подтверждение входа в VOLT FIT AI' }],
    [
      'expo-camera',
      {
        cameraPermission: 'Камера нужна, чтобы сканировать штрихкоды продуктов',
        recordAudioAndroid: false,
        barcodeScannerEnabled: true,
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission: 'Доступ к фото нужен, чтобы добавить фото прогресса из галереи',
        cameraPermission: 'Камера нужна, чтобы сделать фото прогресса',
        // false здесь заблокировал бы RECORD_AUDIO для всего приложения, а он нужен голосу.
        microphonePermission: 'Микрофон нужен для голосовых команд и записи видео техники',
      },
    ],
    [
      'expo-audio',
      {
        microphonePermission:
          'Микрофон нужен для голосовых команд: «жим 80 на 8», «отдых 2 минуты»',
        enableBackgroundRecording: false,
        enableBackgroundPlayback: false,
      },
    ],
    // Health Connect: экран обоснования разрешений и minSdk 26 (требование Health Connect).
    'react-native-health-connect',
    ['expo-build-properties', { android: { minSdkVersion: 26 } }],
    // Локальные уведомления; push (итоги недели) — после добавления ключа FCM в проект EAS.
    [
      'expo-notifications',
      { icon: './assets/notification-icon.png', color: '#CCFF00', defaultChannel: 'custom' },
    ],
    // Виджет рабочего стола «Сегодня»: калории, БЖУ, вода (+250 мл), следующая тренировка.
    // Android обновляет виджеты не чаще раза в 30 минут; данные берутся из снимка приложения.
    [
      'react-native-android-widget',
      {
        widgets: [
          {
            name: 'VoltToday',
            label: 'VOLT FIT: сегодня',
            description: 'Калории, БЖУ, вода и следующая тренировка',
            minWidth: '250dp',
            minHeight: '110dp',
            targetCellWidth: 4,
            targetCellHeight: 2,
            resizeMode: 'horizontal|vertical',
            updatePeriodMillis: 1800000,
          },
        ],
      },
    ],
  ],
  experiments: { typedRoutes: true },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? DEFAULT_API_URL,
    apiMirrors: (process.env.EXPO_PUBLIC_API_MIRRORS ?? '')
      .split(',')
      .map((u) => u.trim())
      .filter((u) => u.startsWith('https://')),
    siteUrl: process.env.EXPO_PUBLIC_SITE_URL ?? DEFAULT_SITE_URL,
  },
});
