import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { loadPersonalRecords } from '../../src/core/progress/analytics';
import { getExercisesByIds } from '../../src/core/training/catalog';
import { useLiveQuery } from '../../src/state/AppProvider';
import { Card, Row, Screen } from '../../src/ui/components';
import { fmt } from '../../src/ui/labels';
import { listItemStyle } from '../../src/ui/nutrition';
import { colors, spacing, t } from '../../src/ui/theme';

const dateFmt = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const d = (s: string) => dateFmt.format(new Date(`${s}T12:00:00Z`));

/** Личные рекорды: фактический 1ПМ и оценочный 1ПМ показываются раздельно. */
export default function Strength() {
  const { data } = useLiveQuery(async (db) => {
    const prs = await loadPersonalRecords(db, 40);
    return {
      prs,
      names: await getExercisesByIds(
        db,
        prs.map((p) => p.exerciseId),
      ),
    };
  }, []);

  return (
    <Screen edges={['bottom']}>
      <Text style={t.caption}>
        Фактический рекорд — вес, реально поднятый на 1 повторение. Оценка 1ПМ — расчёт по формуле
        Эпли по подходам до 12 повторений; это ориентир, а не результат.
      </Text>
      {data?.prs.length === 0 ? (
        <Card title="Рекордов пока нет">
          <Text style={t.bodySecondary}>
            Заверши тренировку с рабочими подходами — рекорды появятся здесь.
          </Text>
        </Card>
      ) : null}
      {data?.prs.map((p) => (
        <Pressable
          key={p.exerciseId}
          accessibilityRole="button"
          accessibilityLabel={`${data.names.get(p.exerciseId)?.nameRu ?? p.exerciseId}: график`}
          onPress={() =>
            router.push({ pathname: '/progress/charts', params: { metric: `e:${p.exerciseId}` } })
          }
          style={listItemStyle}
        >
          <Text style={t.bodyStrong}>{data.names.get(p.exerciseId)?.nameRu ?? p.exerciseId}</Text>
          <View style={{ gap: spacing.xxs }}>
            <Line
              label="Фактический 1ПМ"
              value={p.actual1Rm ? `${fmt(p.actual1Rm.weightKg)} кг · ${d(p.actual1Rm.date)}` : '—'}
              strong
            />
            <Line
              label="Оценка 1ПМ"
              value={
                p.estimated1Rm
                  ? `≈ ${fmt(p.estimated1Rm.value)} кг (${fmt(p.estimated1Rm.weightKg)} × ${p.estimated1Rm.reps}) · ${d(p.estimated1Rm.date)}`
                  : '—'
              }
            />
            {p.heaviest ? (
              <Line
                label="Наибольший вес"
                value={`${fmt(p.heaviest.weightKg)} кг × ${p.heaviest.reps}`}
              />
            ) : null}
            {p.mostReps ? (
              <Line
                label="Больше всего повторений"
                value={`${p.mostReps.reps}${p.mostReps.weightKg ? ` × ${fmt(p.mostReps.weightKg)} кг` : ''} · ${d(p.mostReps.date)}`}
              />
            ) : null}
            <Text style={t.caption}>
              Рабочих подходов: {p.workingSets} · нажми, чтобы открыть график
            </Text>
          </View>
        </Pressable>
      ))}
    </Screen>
  );
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Row style={{ justifyContent: 'space-between', gap: spacing.sm }}>
      <Text style={t.bodySecondary}>{label}</Text>
      <Text
        style={[
          strong ? t.bodyStrong : t.body,
          {
            flexShrink: 1,
            textAlign: 'right',
            color: strong ? colors.primary : colors.textPrimary,
          },
        ]}
      >
        {value}
      </Text>
    </Row>
  );
}
