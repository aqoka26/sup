import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold } from '@expo-google-fonts/inter';
import {
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from '@expo-google-fonts/manrope';
import { fontFamilies } from '@volt/design-tokens';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider, useApp } from '../src/state/AppProvider';
import { colors } from '../src/ui/theme';

void SplashScreen.preventAutoHideAsync();

function Navigator() {
  const { phase } = useApp();
  useEffect(() => {
    if (phase.kind !== 'booting') void SplashScreen.hideAsync();
  }, [phase.kind]);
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
