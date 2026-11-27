import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppProvider } from '@/store/AppStore';
import { colors } from '@/theme';

export default function RootLayout() {
  return (
    <SafeAreaProvider style={{ backgroundColor: colors.bg }}>
      <AppProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.bg },
            headerTintColor: colors.text,
            headerTitleStyle: { fontWeight: '800' },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: colors.bg },
            headerBackTitle: 'Назад',
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="exercise/[id]" options={{ title: 'Техника' }} />
          <Stack.Screen name="workout/active" options={{ title: 'Тренировка', gestureEnabled: false }} />
          <Stack.Screen name="scanner" options={{ title: 'Сканер', headerTransparent: true }} />
          <Stack.Screen name="add-food" options={{ title: 'Добавить продукт', presentation: 'modal' }} />
          <Stack.Screen name="recipe/[id]" options={{ title: 'Рецепт' }} />
          <Stack.Screen name="measurements" options={{ title: 'Новый замер', presentation: 'modal' }} />
          <Stack.Screen name="edit-profile" options={{ title: 'Профиль', presentation: 'modal' }} />
        </Stack>
      </AppProvider>
    </SafeAreaProvider>
  );
}
