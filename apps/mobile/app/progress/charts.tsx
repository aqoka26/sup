import {
  comparePeriods,
  filterRange,
  periodRange,
  previousPeriodRange,
  summarizeSeries,
  toLocalDate,
  type ChartPeriod,
} from '@volt/calculations';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  DAILY_AGGREGATION,
  loadPersonalRecords,
  loadSeries,
  type ChartMetric,
  type DailyMetric,
} from '../../src/core/progress/analytics';
import {
  CIRCUMFERENCE_METRICS,
  PAIRED_METRICS,
  type MeasurementMetric,
} from '../../src/core/progress/measurements';
import { getExercisesByIds } from '../../src/core/training/catalog';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Card, Chips, Row, Screen } from '../../src/ui/components';
import {
  DAILY_METRIC_LABELS,
  fmt,
  MEASUREMENT_LABELS,
  measurementUnit,
  options,
  PERIOD_LABELS,
} from '../../src/ui/labels';
import { LineChart } from '../../src/ui/LineChart';
import { colors, spacing, t } from '../../src/ui/theme';

type Group = 'body' | 'circ' | 'strength' | 'nutrition' | 'activity';
const GROUPS: { value: Group; label: string }[] = [
  { value: 'body', label: 'Тело' },
  { value: 'circ', label: 'Объёмы' },
  { value: 'strength', label: 'Сила' },
  { value: 'nutrition', label: 'Питание' },
  { value: 'activity', label: 'Активность и сон' },
];
const DAILY_BY_GROUP: Record<'nutrition' | 'activity' | 'strength', DailyMetric[]> = {
  nutrition: ['calories', 'protein', 'water'],
  activity: ['workout_minutes', 'steps', 'sleep_hours'],
  strength: ['tonnage', 'sets'],
};

function parseKey(key: string): ChartMetric {
  const [kind, a, b] = key.split(':');
  if (kind === 'e') return { kind: 'e1rm', exerciseId: a! };
  if (kind === 'd') return { kind: 'daily', metric: a as DailyMetric };
  return {
    kind: 'measurement',
    metric: a as MeasurementMetric,
    side: (b as 'left' | 'right' | undefined) ?? 'none',
  };
}

export default function Charts() {
  const params = useLocalSearchParams<{ metric?: string }>();
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const [period, setPeriod] = useState<ChartPeriod>('3m');
  const [key, setKey] = useState(params.metric ?? 'm:weight');
  const [group, setGroup] = useState<Group>(
    key.startsWith('e:') || key === 'd:tonnage' || key === 'd:sets'
      ? 'strength'
      : key.startsWith('d:')
        ? DAILY_BY_GROUP.nutrition.includes(key.slice(2) as DailyMetric)
          ? 'nutrition'
          : 'activity'
        : key === 'm:weight' || key === 'm:body_fat_percent'
          ? 'body'
          : 'circ',
  );
  const metric = parseKey(key);

  const { data } = useLiveQuery(
    async (db) => {
      const prs = await loadPersonalRecords(db, 12);
      const names = await getExercisesByIds(
        db,
        prs.map((p) => p.exerciseId),
      );
      // Для сравнения с прошлым периодом (и скользящего среднего) загружается и предыдущий интервал.
      const from = previousPeriodRange(period, today)?.from ?? null;
      const series = await loadSeries(db, metric, from);
      return { prs, names, series };
    },
    [key, period, today],
  );

  const range = periodRange(period, today);
  const points = filterRange(data?.series.points ?? [], range);
  const trend = data?.series.trend ? filterRange(data.series.trend, range) : null;
  const summary = summarizeSeries(points);
  const meta =
    metric.kind === 'measurement'
      ? {
          label: MEASUREMENT_LABELS[metric.metric],
          unit: measurementUnit(metric.metric),
          digits: 1,
        }
      : metric.kind === 'e1rm'
        ? {
            label: `1ПМ: ${data?.names.get(metric.exerciseId)?.nameRu ?? 'упражнение'}`,
            unit: 'кг',
            digits: 1,
          }
        : DAILY_METRIC_LABELS[metric.metric];
  const mode = metric.kind === 'daily' ? DAILY_AGGREGATION[metric.metric] : 'last';
  const cmp = comparePeriods(data?.series.points ?? [], period, today, mode);
  const v = (x: number | null) => (x === null ? '—' : `${fmt(x, meta.digits)} ${meta.unit}`.trim());

  const metricOptions: { value: string; label: string }[] =
    group === 'body'
      ? [
          { value: 'm:weight', label: 'Вес' },
          { value: 'm:body_fat_percent', label: 'Процент жира' },
        ]
      : group === 'circ'
        ? CIRCUMFERENCE_METRICS.flatMap((m) =>
            PAIRED_METRICS.has(m)
              ? [
                  { value: `m:${m}:left`, label: `${MEASUREMENT_LABELS[m]} Л` },
                  { value: `m:${m}:right`, label: `${MEASUREMENT_LABELS[m]} П` },
                ]
              : [{ value: `m:${m}`, label: MEASUREMENT_LABELS[m] }],
          )
        : group === 'strength'
          ? [
              ...DAILY_BY_GROUP.strength.map((d) => ({
                value: `d:${d}`,
                label: DAILY_METRIC_LABELS[d].label,
              })),
              ...(data?.prs ?? [])
                .filter((p) => p.e1rmByDay.length)
                .map((p) => ({
                  value: `e:${p.exerciseId}`,
                  label: `1ПМ ${data?.names.get(p.exerciseId)?.nameRu ?? p.exerciseId}`,
                })),
            ]
          : DAILY_BY_GROUP[group].map((d) => ({
              value: `d:${d}`,
              label: DAILY_METRIC_LABELS[d].label,
            }));

  return (
    <Screen edges={['bottom']}>
      <Chips options={GROUPS} value={group} onChange={(g) => setGroup(g)} />
      <Chips options={metricOptions} value={key} onChange={setKey} />
      <Chips options={options(PERIOD_LABELS)} value={period} onChange={setPeriod} />
      <Card title={meta.label}>
        <LineChart
          points={points}
          trend={trend}
          unit={meta.unit}
          digits={meta.digits}
          label={meta.label}
          color={
            metric.kind === 'daily' && metric.metric === 'protein' ? colors.protein : colors.primary
          }
        />
      </Card>
      {summary.count ? (
        <Card title="За период">
          <Info label="Дней с данными" value={String(summary.count)} />
          {mode === 'last' ? (
            <>
              <Info label="Последнее значение" value={v(summary.last?.value ?? null)} />
              <Info
                label="Изменение"
                value={
                  summary.change === null
                    ? '—'
                    : `${summary.change > 0 ? '+' : ''}${v(summary.change)}`
                }
              />
            </>
          ) : (
            <Info
              label={mode === 'sum' ? 'Сумма' : 'Среднее по дням с данными'}
              value={v(
                mode === 'sum'
                  ? (cmp?.current ?? points.reduce((s, p) => s + p.value, 0))
                  : summary.mean,
              )}
            />
          )}
          <Info label="Минимум / максимум" value={`${v(summary.min)} / ${v(summary.max)}`} />
        </Card>
      ) : null}
      {cmp ? (
        <Card title="Сравнение с прошлым периодом">
          <Info label="Сейчас" value={`${v(cmp.current)} (${cmp.currentDays} дн.)`} />
          <Info label="Прошлый период" value={`${v(cmp.previous)} (${cmp.previousDays} дн.)`} />
          <Info
            label="Разница"
            value={
              cmp.delta === null
                ? 'нет данных для сравнения'
                : `${cmp.delta > 0 ? '+' : ''}${v(cmp.delta)}${cmp.deltaPercent !== null ? ` (${cmp.deltaPercent > 0 ? '+' : ''}${fmt(cmp.deltaPercent)}%)` : ''}`
            }
          />
        </Card>
      ) : null}
      {metric.kind === 'measurement' && metric.metric === 'weight' ? (
        <Text style={t.caption}>
          Вес колеблется день ко дню из-за воды и еды. Ориентируйся на скользящее среднее, а не на
          отдельные взвешивания.
        </Text>
      ) : null}
      {metric.kind === 'e1rm' ? (
        <Text style={t.caption}>
          Оценка 1ПМ по формуле Эпли для подходов до 12 повторений. Подход на 1 повтор — фактический
          вес.
        </Text>
      ) : null}
    </Screen>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <Row style={{ justifyContent: 'space-between', gap: spacing.sm }}>
      <Text style={t.bodySecondary}>{label}</Text>
      <View style={{ flexShrink: 1 }}>
        <Text style={[t.body, { textAlign: 'right' }]}>{value}</Text>
      </View>
    </Row>
  );
}
