import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import {
  getExercise,
  getExercisesByIds,
  getReference,
  setFavorite,
} from '../../src/core/training/catalog';
import { lastPerformance } from '../../src/core/training/workout';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, Screen } from '../../src/ui/components';
import { DIFFICULTY_LABELS, LOCATION_LABELS } from '../../src/ui/labels';
import { colors, t } from '../../src/ui/theme';

export default function ExerciseDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const account = useAccount();
  const { data } = useLiveQuery(
    async (db) => {
      const e = await getExercise(db, id);
      if (!e) return null;
      const [ref, alts, last] = await Promise.all([
        getReference(db),
        getExercisesByIds(db, e.alternativeIds),
        lastPerformance(db, id),
      ]);
      return { e, ref, alts: [...alts.values()], last };
    },
    [id],
  );

  if (!data)
    return (
      <Screen edges={['bottom']}>
        <Text style={t.bodySecondary}>Упражнение не найдено</Text>
      </Screen>
    );
  const { e } = data;
  const muscle = (mid: string) => data.ref.muscleGroups.find((m) => m.id === mid)?.nameRu ?? mid;
  const equipment = e.equipmentIds.map(
    (q) => data.ref.equipment.find((x) => x.id === q)?.nameRu ?? q,
  );

  const toggleFavorite = async () => {
    await setFavorite(account.store.db, e.id, !e.isFavorite);
    account.store.bus.emit('sync');
  };

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: e.nameRu }} />
      <Text style={t.caption}>{e.nameEn}</Text>
      {e.descriptionRu ? <Text style={t.body}>{e.descriptionRu}</Text> : null}
      <Button
        kind="secondary"
        label={e.isFavorite ? '★ В избранном' : '☆ В избранное'}
        onPress={() => void toggleFavorite()}
      />
      <Card title="Мышцы и оборудование">
        <Text style={t.body}>Основная: {muscle(e.primaryMuscleId)}</Text>
        {e.secondaryMuscleIds.length ? (
          <Text style={t.bodySecondary}>
            Вспомогательные: {e.secondaryMuscleIds.map(muscle).join(', ')}
          </Text>
        ) : null}
        <Text style={t.bodySecondary}>Оборудование: {equipment.join(', ')}</Text>
        <Text style={t.bodySecondary}>
          Где: {e.locations.map((l) => LOCATION_LABELS[l]).join(', ')} ·{' '}
          {DIFFICULTY_LABELS[e.difficulty]}
          {e.unilateral ? ' · на каждую сторону' : ''}
        </Text>
      </Card>
      <Card title="Техника">
        {e.steps.map((s, i) => (
          <Text key={i} style={t.body}>
            {i + 1}. {s}
          </Text>
        ))}
        {e.breathingRu ? <Text style={t.bodySecondary}>Дыхание: {e.breathingRu}</Text> : null}
      </Card>
      {e.commonMistakes.length ? (
        <Card title="Частые ошибки">
          {e.commonMistakes.map((m, i) => (
            <Text key={i} style={t.body}>
              • {m}
            </Text>
          ))}
        </Card>
      ) : null}
      {e.precautions.length ? (
        <Card title="Безопасность">
          {e.precautions.map((m, i) => (
            <Text key={i} style={[t.body, { color: colors.warning }]}>
              {m}
            </Text>
          ))}
        </Card>
      ) : null}
      {data.last ? (
        <Card title="Прошлый раз">
          <Text style={t.bodySecondary}>{data.last.localDate}</Text>
          {data.last.sets.map((s, i) => (
            <Text key={i} style={t.body}>
              {s.weightKg != null ? `${s.weightKg} кг × ` : ''}
              {s.reps != null ? `${s.reps}` : s.durationSec != null ? `${s.durationSec} сек` : '—'}
            </Text>
          ))}
        </Card>
      ) : null}
      {data.alts.length ? (
        <Card title="Альтернативы">
          {data.alts.map((a) => (
            <Text
              key={a.id}
              style={[t.body, { color: colors.primary }]}
              onPress={() => router.push(`/exercises/${a.id}`)}
            >
              {a.nameRu}
            </Text>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}
