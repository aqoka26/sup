import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { getProfile } from '../../src/core/data/queries';
import { getReference, searchExercises } from '../../src/core/training/catalog';
import { addExerciseToWorkout, replaceExercise } from '../../src/core/training/workout';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Chips, ErrorText, Field, Screen } from '../../src/ui/components';
import { colors, radii, spacing, t } from '../../src/ui/theme';

/**
 * Каталог упражнений. С параметром sessionId экран работает как выбор упражнения
 * для идущей тренировки (добавить или заменить, если передан replace).
 */
export default function Exercises() {
  const params = useLocalSearchParams<{ sessionId?: string; replace?: string; only?: string }>();
  const account = useAccount();
  const [query, setQuery] = useState('');
  const [muscle, setMuscle] = useState<string | null>(null);
  const [myPlace, setMyPlace] = useState(false);
  const [favorites, setFavorites] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picking = Boolean(params.sessionId);

  const { data } = useLiveQuery(
    async (db) => {
      const [ref, profile] = await Promise.all([getReference(db), getProfile(db)]);
      const list = await searchExercises(db, {
        query,
        muscleId: muscle,
        location: myPlace ? (profile?.trainingLocation ?? null) : null,
        favoritesOnly: favorites,
      });
      const only = params.only ? new Set(params.only.split(',')) : null;
      return { ref, list: only ? list.filter((e) => only.has(e.id)) : list };
    },
    [query, muscle, myPlace, favorites, params.only],
  );

  const muscleName = new Map(data?.ref.muscleGroups.map((m) => [m.id, m.nameRu]) ?? []);

  const pick = async (id: string) => {
    const ex = data?.list.find((e) => e.id === id);
    if (!ex || !params.sessionId) return router.push(`/exercises/${id}`);
    setError(null);
    try {
      if (params.replace) await replaceExercise(account.actions, params.replace, ex);
      else
        await addExerciseToWorkout(account.actions, params.sessionId, {
          exercise: ex,
          sets: 3,
          repMin: ex.tracking === 'time' ? 30 : ex.tracking === 'cardio' ? 20 : 8,
          repMax: ex.tracking === 'reps' ? 12 : ex.tracking === 'time' ? 45 : 30,
          restSec: 90,
        });
      router.back();
    } catch (e) {
      setError(
        e instanceof Error && e.message === 'EXERCISE_HAS_COMPLETED_SETS'
          ? 'Нельзя заменить упражнение, в котором уже есть выполненные подходы'
          : 'Не удалось изменить тренировку',
      );
    }
  };

  return (
    <Screen edges={['bottom']}>
      {picking ? (
        <Text style={t.bodySecondary}>
          {params.replace ? 'Выбери замену' : 'Выбери упражнение для тренировки'}
        </Text>
      ) : null}
      <Field
        label="Поиск"
        value={query}
        onChangeText={setQuery}
        placeholder="Например: жим, присед, pull"
      />
      <Chips
        multiple
        options={[
          { value: 'place', label: 'Для моего места' },
          { value: 'fav', label: 'Избранное' },
        ]}
        value={[...(myPlace ? ['place' as const] : []), ...(favorites ? ['fav' as const] : [])]}
        onChange={(v) => (v === 'place' ? setMyPlace((x) => !x) : setFavorites((x) => !x))}
      />
      <Chips
        options={[
          { value: '', label: 'Все мышцы' },
          ...(data?.ref.muscleGroups
            .filter((m) => !m.parentId || m.id === 'lats')
            .map((m) => ({ value: m.id, label: m.nameRu })) ?? []),
        ]}
        value={muscle ?? ''}
        onChange={(v) => setMuscle(v || null)}
      />
      <ErrorText>{error}</ErrorText>
      <Text style={t.caption}>Найдено: {data?.list.length ?? 0}</Text>
      {data?.list.map((e) => (
        <Pressable
          key={e.id}
          accessibilityRole="button"
          accessibilityLabel={e.nameRu}
          onPress={() => void pick(e.id)}
          onLongPress={() => router.push(`/exercises/${e.id}`)}
          style={{
            backgroundColor: colors.card,
            borderRadius: radii.md,
            padding: spacing.sm,
            borderWidth: 1,
            borderColor: colors.cardBorder,
          }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={[t.body, { flex: 1 }]}>{e.nameRu}</Text>
            {e.isFavorite ? <Text style={[t.caption, { color: colors.primary }]}>★</Text> : null}
          </View>
          <Text style={t.caption}>
            {muscleName.get(e.primaryMuscleId) ?? e.primaryMuscleId} · {e.nameEn}
          </Text>
        </Pressable>
      ))}
    </Screen>
  );
}
