import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { Button, Card, Screen } from '@/components/ui';
import { CalorieRing, MacroBar } from '@/components/charts';
import { useApp } from '@/store/AppStore';
import { programForDay } from '@/data/exercises';
import { GOAL_LABELS } from '@/lib/nutrition';
import { colors, font, radius, spacing } from '@/theme';

function greeting() {
  const h = new Date().getHours();
  if (h < 6) return 'Доброй ночи';
  if (h < 12) return 'Доброе утро';
  if (h < 18) return 'Добрый день';
  return 'Добрый вечер';
}

function WaterTracker() {
  const { waterToday, profile, addWater } = useApp();
  const goal = profile.waterGoalMl;
  const pct = Math.min(waterToday / goal, 1);
  const cells = 10;
  const filled = Math.round(pct * cells);

  const add = (ml: number) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    addWater(ml);
  };

  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <View>
          <Text style={font.overline}>Вода</Text>
          <Text style={[font.number, { color: colors.water }]}>
            {(waterToday / 1000).toFixed(2)}
            <Text style={font.caption}> / {(goal / 1000).toFixed(1)} л</Text>
          </Text>
        </View>
        <Ionicons name="water" size={28} color={colors.water} />
      </View>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {Array.from({ length: cells }).map((_, i) => (
          <View
            key={i}
            style={{ flex: 1, height: 28, borderRadius: 6, backgroundColor: i < filled ? colors.water : colors.track }}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button title="+250 мл" variant="secondary" onPress={() => add(250)} style={{ flex: 1 }} />
        <Button title="+500 мл" variant="secondary" onPress={() => add(500)} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

function QuickAction({ icon, label, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onPress();
      }}
      style={({ pressed }) => ({
        flex: 1,
        backgroundColor: colors.accent,
        borderRadius: radius.card,
        padding: spacing.lg,
        gap: spacing.sm,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Ionicons name={icon} size={26} color={colors.accentText} />
      <Text style={{ color: colors.accentText, fontWeight: '900', fontSize: 15 }}>{label}</Text>
    </Pressable>
  );
}

export default function HomeScreen() {
  const { profile, targets, consumed, workouts } = useApp();
  const program = programForDay();
  const doneToday = workouts.some((w) => new Date(w.started_at).toDateString() === new Date().toDateString());

  return (
    <Screen>
      <View>
        <Text style={font.caption}>{greeting()},</Text>
        <Text style={font.h1}>{profile.name} 💪</Text>
        <Text style={[font.caption, { color: colors.accent, marginTop: 2 }]}>Цель: {GOAL_LABELS[profile.goal]}</Text>
      </View>

      <Card style={{ alignItems: 'center' }}>
        <CalorieRing eaten={consumed.calories} goal={targets.calories} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-around', alignSelf: 'stretch' }}>
          <View style={{ alignItems: 'center' }}>
            <Text style={font.overline}>Съедено</Text>
            <Text style={font.h2}>{consumed.calories}</Text>
          </View>
          <View style={{ alignItems: 'center' }}>
            <Text style={font.overline}>Осталось</Text>
            <Text style={[font.h2, { color: colors.accent }]}>{Math.max(targets.calories - consumed.calories, 0)}</Text>
          </View>
          <View style={{ alignItems: 'center' }}>
            <Text style={font.overline}>Цель</Text>
            <Text style={font.h2}>{targets.calories}</Text>
          </View>
        </View>
        <View style={{ alignSelf: 'stretch', gap: spacing.md }}>
          <MacroBar label="Белки" value={consumed.protein} goal={targets.protein} color={colors.protein} />
          <MacroBar label="Жиры" value={consumed.fats} goal={targets.fats} color={colors.fats} />
          <MacroBar label="Углеводы" value={consumed.carbs} goal={targets.carbs} color={colors.carbs} />
        </View>
      </Card>

      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <QuickAction icon="scan" label="Сканировать еду" onPress={() => router.push('/scanner')} />
        <QuickAction icon="sparkles" label="Спросить ИИ-тренера" onPress={() => router.push('/coach')} />
      </View>

      <WaterTracker />

      <Card>
        <Text style={font.overline}>Тренировка дня</Text>
        {program ? (
          <>
            <Text style={font.h1}>{program.title}</Text>
            <Text style={font.caption}>
              {program.focus} · {program.exercises.length} упражнений ·{' '}
              {program.exercises.reduce((s, e) => s + e.sets, 0)} подходов
            </Text>
            {doneToday ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name="checkmark-circle" size={18} color={colors.accent} />
                <Text style={[font.caption, { color: colors.accent }]}>Сегодня уже тренировался — отличная работа!</Text>
              </View>
            ) : null}
            <Button
              title="Начать тренировку"
              icon="play"
              onPress={() => router.push({ pathname: '/workout/active', params: { programId: program.id } })}
            />
          </>
        ) : (
          <>
            <Text style={font.h1}>День отдыха</Text>
            <Text style={font.caption}>Восстановление — часть прогресса. Прогулка, растяжка и сон 8 часов.</Text>
            <Button title="Выбрать тренировку" variant="secondary" onPress={() => router.push('/workouts')} />
          </>
        )}
      </Card>
    </Screen>
  );
}
