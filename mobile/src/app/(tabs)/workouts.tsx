import React, { useMemo, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Card, Chip, ChipRow, Empty, Screen, SectionTitle } from '@/components/ui';
import { EXERCISES, MUSCLE_GROUPS, PROGRAMS, programForDay, type MuscleGroup } from '@/data/exercises';
import { useApp } from '@/store/AppStore';
import { colors, font, radius, spacing } from '@/theme';

const GROUP_LABEL = Object.fromEntries(MUSCLE_GROUPS.map((g) => [g.id, g.label])) as Record<MuscleGroup, string>;

export default function WorkoutsScreen() {
  const [group, setGroup] = useState<MuscleGroup | 'all'>('all');
  const [query, setQuery] = useState('');
  const { workouts } = useApp();
  const todayProgram = programForDay();

  const list = useMemo(
    () =>
      EXERCISES.filter(
        (e) => (group === 'all' || e.group === group) && e.name.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [group, query],
  );

  return (
    <Screen>
      <Text style={font.h1}>Тренировки</Text>

      <SectionTitle title="Программы" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.md }}>
        {PROGRAMS.map((p) => (
          <Card
            key={p.id}
            style={{ width: 200, borderColor: p.id === todayProgram?.id ? colors.accent : colors.cardBorder }}
            onPress={() => router.push({ pathname: '/workout/active', params: { programId: p.id } })}
          >
            {p.id === todayProgram?.id ? <Text style={[font.overline, { color: colors.accent }]}>Сегодня</Text> : null}
            <Text style={font.h3}>{p.title}</Text>
            <Text style={font.caption}>{p.focus}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="play-circle" size={20} color={colors.accent} />
              <Text style={[font.caption, { color: colors.text }]}>{p.exercises.length} упражнений</Text>
            </View>
          </Card>
        ))}
      </ScrollView>

      <SectionTitle title="База упражнений" />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
          backgroundColor: colors.card,
          borderRadius: radius.input,
          borderWidth: 1,
          borderColor: colors.cardBorder,
          paddingHorizontal: spacing.md,
        }}
      >
        <Ionicons name="search" size={18} color={colors.textSecondary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Поиск упражнения"
          placeholderTextColor={colors.textSecondary}
          style={{ flex: 1, color: colors.text, paddingVertical: 12, fontSize: 15 }}
        />
      </View>
      <ChipRow>
        {MUSCLE_GROUPS.map((g) => (
          <Chip key={g.id} label={g.label} active={group === g.id} onPress={() => setGroup(g.id)} />
        ))}
      </ChipRow>

      {list.length === 0 ? <Empty icon="barbell-outline" text="Ничего не найдено" /> : null}
      {list.map((e) => (
        <Card key={e.id} onPress={() => router.push({ pathname: '/exercise/[id]', params: { id: e.id } })}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                backgroundColor: colors.elevated,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="barbell" size={22} color={colors.accent} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={font.h3}>{e.name}</Text>
              <Text style={font.caption}>
                {GROUP_LABEL[e.group]} · {e.equipment}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
          </View>
        </Card>
      ))}

      <SectionTitle title="История" />
      {workouts.length === 0 ? (
        <Empty icon="time-outline" text="Здесь появятся завершённые тренировки" />
      ) : (
        workouts.slice(0, 10).map((w) => (
          <Card key={w.id}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <View>
                <Text style={font.h3}>{w.title}</Text>
                <Text style={font.caption}>
                  {new Date(w.started_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })} ·{' '}
                  {w.sets.filter((s) => s.done).length} подходов
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[font.h2, { color: colors.accent }]}>{w.tonnage_kg.toLocaleString('ru-RU')}</Text>
                <Text style={font.caption}>кг тоннаж</Text>
              </View>
            </View>
          </Card>
        ))
      )}
    </Screen>
  );
}
