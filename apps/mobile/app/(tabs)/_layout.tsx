import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import type { ColorValue } from 'react-native';
import { colors } from '../../src/ui/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

function icon(name: IconName) {
  return ({ color, size }: { color: ColorValue; size: number }) => (
    <Ionicons
      name={name}
      color={typeof color === 'string' ? color : colors.textSecondary}
      size={size}
    />
  );
}

/** Ровно пять основных вкладок (раздел 10 ТЗ). */
export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.cardBorder },
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Главная', tabBarIcon: icon('home-outline') }} />
      <Tabs.Screen
        name="workouts"
        options={{ title: 'Тренировки', tabBarIcon: icon('barbell-outline') }}
      />
      <Tabs.Screen
        name="nutrition"
        options={{ title: 'Питание', tabBarIcon: icon('restaurant-outline') }}
      />
      <Tabs.Screen
        name="coach"
        options={{ title: 'ИИ-Тренер', tabBarIcon: icon('sparkles-outline') }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: 'Профиль', tabBarIcon: icon('person-outline') }}
      />
    </Tabs>
  );
}
