import { router } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { getActiveWorkoutId, getWorkout } from '../core/training/workout';
import { useLiveQuery } from '../state/AppProvider';
import { colors, radii, spacing, t } from './theme';

/** Быстрый возврат в идущую тренировку из любого раздела. */
export function ActiveWorkoutBanner() {
  const { data } = useLiveQuery(async (db) => {
    const id = await getActiveWorkoutId(db);
    return id ? getWorkout(db, id) : null;
  }, []);
  if (!data) return null;
  const done = data.exercises.flatMap((e) => e.sets).filter((s) => s.completed).length;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Идёт тренировка ${data.name}. Вернуться`}
      onPress={() => router.push(`/workout/${data.id}`)}
      style={{
        backgroundColor: colors.primary,
        borderRadius: radii.card,
        padding: spacing.md,
        gap: spacing.xxs,
      }}
    >
      <Text style={[t.label, { color: colors.onPrimary }]}>ИДЁТ ТРЕНИРОВКА</Text>
      <Text style={[t.h3, { color: colors.onPrimary }]}>{data.name}</Text>
      <Text style={[t.caption, { color: colors.onPrimary }]}>
        Выполнено подходов: {done} · нажми, чтобы вернуться
      </Text>
    </Pressable>
  );
}
