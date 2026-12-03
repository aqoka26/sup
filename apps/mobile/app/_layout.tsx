import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from '@expo-google-fonts/inter';
import {
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from '@expo-google-fonts/manrope';
import { fontFamilies } from '@volt/design-tokens';
import { useFonts } from 'expo-font';
import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useApp } from '../src/state/AppProvider';
import { colors } from '../src/ui/theme';

void SplashScreen.preventAutoHideAsync();

/** Уже обработанное нажатие на уведомление — чтобы не открывать экран повторно. */
let lastHandled: string | null = null;

function Navigator() {
  const { phase } = useApp();
  useEffect(() => {
    if (phase.kind !== 'booting') void SplashScreen.hideAsync();
  }, [phase.kind]);
  // Нажатие на уведомление со ссылкой (идущая тренировка) открывает нужный экран.
  const ready = phase.kind === 'ready';
  useEffect(() => {
    if (!ready) return;
    const open = (r: Notifications.NotificationResponse | null) => {
      if (!r || r.notification.request.identifier + r.notification.date === lastHandled) return;
      lastHandled = r.notification.request.identifier + r.notification.date;
      const url = r.notification.request.content.data?.url;
      if (typeof url === 'string' && url.startsWith('/')) router.push(url as never);
    };
    open(Notifications.getLastNotificationResponse());
    const sub = Notifications.addNotificationResponseReceivedListener(open);
    return () => sub.remove();
  }, [ready]);
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.background },
        headerTintColor: colors.textPrimary,
        contentStyle: { backgroundColor: colors.background },
        headerShadowVisible: false,
      }}
    >
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="welcome" options={{ headerShown: false }} />
      <Stack.Screen name="auth/email" options={{ title: 'Вход по email' }} />
      <Stack.Screen name="onboarding" options={{ headerShown: false, gestureEnabled: false }} />
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="log-weight" options={{ presentation: 'modal', title: 'Записать вес' }} />
      <Stack.Screen name="water" options={{ presentation: 'modal', title: 'Вода' }} />
      <Stack.Screen name="conflicts" options={{ title: 'Конфликты синхронизации' }} />
      <Stack.Screen name="programs/index" options={{ title: 'Программы' }} />
      <Stack.Screen name="programs/[id]" options={{ title: 'Программа' }} />
      <Stack.Screen name="exercises/index" options={{ title: 'Упражнения' }} />
      <Stack.Screen name="exercises/[id]" options={{ title: 'Упражнение' }} />
      <Stack.Screen name="workout/[id]" options={{ title: 'Тренировка' }} />
      <Stack.Screen name="food/add" options={{ title: 'Добавить еду' }} />
      <Stack.Screen name="food/item" options={{ title: 'Продукт' }} />
      <Stack.Screen name="food/entry/[id]" options={{ title: 'Запись дневника' }} />
      <Stack.Screen name="food/scan" options={{ title: 'Сканер' }} />
      <Stack.Screen name="food/photo" options={{ title: 'Фото еды' }} />
      <Stack.Screen name="food/meal-plan" options={{ title: 'Меню от ИИ' }} />
      <Stack.Screen name="food/fridge" options={{ title: 'Умный холодильник' }} />
      <Stack.Screen name="progress/report" options={{ title: 'Отчёт о прогрессе' }} />
      <Stack.Screen name="programs/generate" options={{ title: 'Программа от ИИ' }} />
      <Stack.Screen
        name="food/quick"
        options={{ presentation: 'modal', title: 'Быстрое добавление' }}
      />
      <Stack.Screen name="food/product-form" options={{ title: 'Свой продукт' }} />
      <Stack.Screen name="food/my-products" options={{ title: 'Мои продукты' }} />
      <Stack.Screen name="recipes/index" options={{ title: 'Рецепты' }} />
      <Stack.Screen name="recipes/[id]" options={{ title: 'Рецепт' }} />
      <Stack.Screen name="progress/measure" options={{ title: 'Новый замер' }} />
      <Stack.Screen name="progress/measurements" options={{ title: 'История замеров' }} />
      <Stack.Screen name="progress/charts" options={{ title: 'Графики' }} />
      <Stack.Screen name="progress/strength" options={{ title: 'Силовые рекорды' }} />
      <Stack.Screen name="progress/photos" options={{ title: 'Фото прогресса' }} />
      <Stack.Screen name="progress/health" options={{ title: 'Health Connect' }} />
      <Stack.Screen name="progress/data" options={{ title: 'Экспорт и импорт' }} />
      <Stack.Screen name="progress/muscles" options={{ title: 'Карта мышц' }} />
      <Stack.Screen name="planner/index" options={{ title: 'Календарь' }} />
      <Stack.Screen name="planner/event" options={{ title: 'Событие' }} />
      <Stack.Screen name="achievements" options={{ title: 'Достижения' }} />
      <Stack.Screen name="settings/notifications" options={{ title: 'Напоминания' }} />
      <Stack.Screen name="recovery" options={{ title: 'Восстановление' }} />
      <Stack.Screen name="coach/[id]" options={{ title: 'Диалог' }} />
      <Stack.Screen name="coach/memory" options={{ title: 'Память и согласия' }} />
      <Stack.Screen name="coach/technique" options={{ title: 'Разбор техники' }} />
    </Stack>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    [fontFamilies.display]: Manrope_600SemiBold,
    [fontFamilies.displayBold]: Manrope_700Bold,
    [fontFamilies.displayExtraBold]: Manrope_800ExtraBold,
    [fontFamilies.body]: Inter_400Regular,
    [fontFamilies.bodyMedium]: Inter_500Medium,
    [fontFamilies.bodySemiBold]: Inter_600SemiBold,
  });
  // При ошибке загрузки шрифтов продолжаем с системными — приложение должно работать.
  if (!fontsLoaded && !fontError) return null;
  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="light" />
        <Navigator />
      </AppProvider>
    </SafeAreaProvider>
  );
}
