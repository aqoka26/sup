import React from 'react';
import { Text, View } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Button, Card, Empty, Screen } from '@/components/ui';
import { ExerciseDemo } from '@/components/ExerciseDemo';
import { exerciseById } from '@/data/exercises';
import { colors, font, spacing } from '@/theme';

const STEPS: { key: 'start' | 'effort' | 'return' | 'breathing'; title: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { key: 'start', title: 'Исходное положение', icon: 'body-outline' },
  { key: 'effort', title: 'Фаза усилия', icon: 'flash-outline' },
  { key: 'return', title: 'Возврат', icon: 'refresh-outline' },
  { key: 'breathing', title: 'Дыхание', icon: 'leaf-outline' },
];

export default function ExerciseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ex = exerciseById(String(id));
  if (!ex) return <Empty icon="alert-circle-outline" text="Упражнение не найдено" />;

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: ex.name }} />
      <ExerciseDemo media={ex.media} group={ex.group} />
      <View>
        <Text style={font.h1}>{ex.name}</Text>
        <Text style={font.caption}>{ex.equipment}</Text>
      </View>

      <Card>
        <Text style={font.overline}>Мышцы</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {ex.primary.map((m) => (
            <View key={m} style={{ backgroundColor: colors.accent, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
              <Text style={{ color: colors.accentText, fontWeight: '800', fontSize: 13 }}>{m}</Text>
            </View>
          ))}
          {ex.secondary.map((m) => (
            <View key={m} style={{ borderColor: colors.cardBorder, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
              <Text style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>{m}</Text>
            </View>
          ))}
        </View>
        <Text style={font.caption}>Целевые — лайм, вспомогательные — контур</Text>
      </Card>

      <Card>
        <Text style={font.overline}>Пошаговая техника</Text>
        {STEPS.map((s, i) => (
          <View key={s.key} style={{ flexDirection: 'row', gap: spacing.md }}>
            <View
              style={{
                width: 32,
                height: 32,
                borderRadius: 16,
                backgroundColor: colors.elevated,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ color: colors.accent, fontWeight: '900' }}>{i + 1}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name={s.icon} size={16} color={colors.accent} />
                <Text style={font.h3}>{s.title}</Text>
              </View>
              <Text style={[font.body, { color: colors.textSecondary }]}>{ex.technique[s.key]}</Text>
            </View>
          </View>
        ))}
      </Card>

      <Card style={{ borderColor: colors.danger, backgroundColor: 'rgba(255,69,58,0.08)' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="warning" size={20} color={colors.danger} />
          <Text style={[font.h3, { color: colors.danger }]}>Частые ошибки и защита от травм</Text>
        </View>
        {ex.mistakes.map((m) => (
          <View key={m} style={{ flexDirection: 'row', gap: 8 }}>
            <Text style={{ color: colors.danger, fontWeight: '900' }}>✕</Text>
            <Text style={[font.body, { flex: 1 }]}>{m}</Text>
          </View>
        ))}
      </Card>

      <Button
        title="Тренировать сейчас"
        icon="play"
        onPress={() => router.push({ pathname: '/workout/active', params: { exerciseId: ex.id } })}
      />
      <Button
        title="Спросить ИИ-тренера о технике"
        icon="sparkles"
        variant="secondary"
        onPress={() =>
          router.push({ pathname: '/coach', params: { prompt: `Разбери технику упражнения «${ex.name}» с учётом моих травм и уровня.` } })
        }
      />
    </Screen>
  );
}
