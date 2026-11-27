import type { ExpoConfig } from 'expo/config';

// Публичные значения берутся из EXPO_PUBLIC_* (файл .env или переменные EAS).
// Секретов здесь нет: GEMINI_API_KEY живёт только на сервере.
const config: ExpoConfig = {
  name: 'SUP Fitness',
  slug: 'sup-fitness',
  scheme: 'supfit',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'dark',
  backgroundColor: '#0D0F12',
  ios: {
    supportsTablet: false,
    bundleIdentifier: 'com.sup.fitness',
  },
  android: {
    package: 'com.sup.fitness',
    versionCode: 1,
    adaptiveIcon: {
      backgroundColor: '#0D0F12',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    permissions: ['android.permission.CAMERA', 'android.permission.VIBRATE'],
    predictiveBackGestureEnabled: false,
  },
  plugins: [
    'expo-router',
    'expo-sqlite',
    'expo-video',
    'expo-image',
    [
      'expo-splash-screen',
      { image: './assets/splash-icon.png', imageWidth: 180, resizeMode: 'contain', backgroundColor: '#0D0F12' },
    ],
    [
      'expo-camera',
      {
        cameraPermission: 'Камера нужна для сканирования штрих-кодов и фото еды.',
        recordAudioAndroid: false,
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission: 'Доступ к галерее нужен для фото прогресса и распознавания еды.',
        cameraPermission: 'Камера нужна для фото прогресса и распознавания еды.',
      },
    ],
  ],
  experiments: {
    typedRoutes: false,
  },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL,
    eas: process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : undefined,
  },
};

export default config;
