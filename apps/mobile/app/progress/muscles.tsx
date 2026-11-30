import { toLocalDate, type MuscleLoadLevel, type MuscleMapPeriod } from '@volt/calculations';
import { muscleLoadScale } from '@volt/design-tokens';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { loadMuscleMap } from '../../src/core/progress/muscles';
import { getExercisesByIds, getReference } from '../../src/core/training/catalog';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { BodyMap, type BodyFigure } from '../../src/ui/BodyMap';
import { Card, Chips, Row, Screen } from '../../src/ui/components';
import {
  BODY_FIGURE_LABELS,
  fmt,
  MUSCLE_LOAD_LABELS,
  MUSCLE_PERIOD_LABELS,
  options,
} from '../../src/ui/labels';
import { colors, spacing, t } from '../../src/ui/theme';

const LEVELS: MuscleLoadLevel[] = ['none', 'moderate', 'high', 'veryHigh'];

export default function MuscleMap() {
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const [period, setPeriod] = useState<MuscleMapPeriod>('week');
  const [figure, setFigure] = useState<BodyFigure | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const { data } = useLiveQuery(
    async (db) => {
      const loads = await loadMuscleMap(db, period, today);
      const ref = await getReference(db);
      const profile = await db.first<{ bmr_sex: BodyFigure | null }>(
        'SELECT bmr_sex FROM profile LIMIT 1',
      );
      const exerciseIds = [...loads.values()].flatMap((l) => l.exerciseIds);
      const exercises = await getExercisesByIds(db, exerciseIds);
      return { loads, ref, sex: profile?.bmr_sex ?? null, exercises };
    },
    [period, today],
  );

  useEffect(() => {
    if (figure === null && data?.sex) setFigure(data.sex);
  }, [data?.sex, figure]);

  const shownFigure = figure ?? 'male';
  const levels = new Map([...(data?.loads.values() ?? [])].map((l) => [l.muscleId, l.level]));
  const name = (id: string) => data?.ref.muscleGroups.find((m) => m.id === id)?.nameRu ?? id;
  const sel = selected ? data?.loads.get(selected) : undefined;
  const ranked = [...(data?.loads.values() ?? [])].sort(
    (a, b) => b.effectiveSets - a.effectiveSets,
  );

  return (
    <Screen edges={['bottom']}>
      <Chips options={options(MUSCLE_PERIOD_LABELS)} value={period} onChange={setPeriod} />
      <Chips options={options(BODY_FIGURE_LABELS)} value={shownFigure} onChange={setFigure} />
      <Card>
        <Row style={{ justifyContent: 'space-around' }}>
          {(['front', 'back'] as const).map((view) => (
            <View key={view} style={{ alignItems: 'center', gap: spacing.xs }}>
              <BodyMap
                view={view}
                figure={shownFigure}
                levels={levels}
                selected={selected}
                onSelect={setSelected}
                width={150}
              />
              <Text style={t.caption}>{view === 'front' ? 'Спереди' : 'Сзади'}</Text>
            </View>
          ))}
        </Row>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
          {LEVELS.map((l) => (
            <Row key={l} style={{ gap: spacing.xs }}>
              <View
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 6,
                  backgroundColor: muscleLoadScale[l].color,
                }}
              />
              <Text style={t.caption}>{MUSCLE_LOAD_LABELS[l]}</Text>
            </Row>
          ))}
        </View>
      </Card>

      {selected ? (
        <Card title={name(selected)}>
          {sel ? (
            <>
              <Text style={t.bodyStrong}>Нагрузка: {MUSCLE_LOAD_LABELS[sel.level]}</Text>
              <Text style={t.bodySecondary}>
                Основная мышца: {sel.primarySets} подх. · вспомогательная: {sel.secondarySets} подх.
                · взвешенно {fmt(sel.effectiveSets, 1)}
              </Text>
              {sel.exerciseIds.map((id) => (
                <Pressable
                  key={id}
                  accessibilityRole="link"
                  onPress={() => router.push(`/exercises/${id}`)}
                >
                  <Text style={[t.body, { color: colors.primary }]}>
                    {data?.exercises.get(id)?.nameRu ?? id}
                  </Text>
                </Pressable>
              ))}
            </>
          ) : (
            <Text style={t.bodySecondary}>
              За выбранный период нет записанных подходов на эту группу мышц.
            </Text>
          )}
        </Card>
      ) : (
        <Text style={t.caption}>Нажми на зону, чтобы увидеть упражнения.</Text>
      )}

      <Card title="Все группы за период">
        {ranked.length ? (
          ranked.map((l) => (
            <Pressable key={l.muscleId} onPress={() => setSelected(l.muscleId)}>
              <Row style={{ justifyContent: 'space-between', paddingVertical: spacing.xs }}>
                <Text style={t.body}>{name(l.muscleId)}</Text>
                <Text style={t.bodySecondary}>
                  {MUSCLE_LOAD_LABELS[l.level]} · {fmt(l.effectiveSets, 1)}
                </Text>
              </Row>
            </Pressable>
          ))
        ) : (
          <Text style={t.bodySecondary}>
            Нет завершённых рабочих подходов за период. Карта заполнится после тренировок.
          </Text>
        )}
      </Card>

      <Text style={t.caption}>
        Карта показывает записанный объём: рабочие подходы, где мышца основная (×1) или
        вспомогательная (×0,5), с поправкой на RPE. Разминочные и незавершённые подходы не
        учитываются. Это не измерение восстановления, усталости или повреждения мышц и не
        медицинская оценка. Ориентир — около 10–20 рабочих подходов на мышцу в неделю; ощущения и
        самочувствие важнее цвета на схеме.
      </Text>
    </Screen>
  );
}
