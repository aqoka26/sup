import { addDays, toLocalDate } from '@volt/calculations';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { getProfile } from '../../src/core/data/queries';
import {
  CIRCUMFERENCE_METRICS,
  latestValues,
  listMeasurementsSince,
  MeasurementError,
  PAIRED_METRICS,
  saveMeasurement,
  type BodyFatMethod,
  type MeasurementValue,
} from '../../src/core/progress/measurements';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { parseAmount } from '../../src/ui/AmountEditor';
import { Button, Card, Chips, ErrorText, Field, Screen } from '../../src/ui/components';
import {
  BODY_FAT_METHOD_LABELS,
  MEASUREMENT_LABELS,
  options,
  SIDE_LABELS,
} from '../../src/ui/labels';
import { spacing, t } from '../../src/ui/theme';

type Key = string; // `${metric}:${side}`

const LIMITS = { weight: [25, 350], body_fat_percent: [2, 75], circ: [5, 250] } as const;

/** Новый замер: каждый сохранённый замер — отдельная запись истории с датой и временем. */
export default function Measure() {
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const [day, setDay] = useState<'today' | 'yesterday'>('today');
  const [values, setValues] = useState<Record<Key, string>>({});
  const [method, setMethod] = useState<BodyFatMethod>('bia_scale');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { data } = useLiveQuery(
    async (db) => ({
      profile: await getProfile(db),
      latest: latestValues(await listMeasurementsSince(db, null)),
    }),
    [],
  );

  const set = (k: Key) => (v: string) => setValues((s) => ({ ...s, [k]: v }));
  const hint = (k: Key, unit: string) => {
    const l = data?.latest.get(k);
    return l ? `Прошлый замер: ${l.value} ${unit} (${l.localDate})` : undefined;
  };

  const save = async () => {
    setError(null);
    const out: MeasurementValue[] = [];
    for (const [k, raw] of Object.entries(values)) {
      if (!raw.trim()) continue;
      const [metric, side] = k.split(':') as [MeasurementValue['metric'], MeasurementValue['side']];
      const v = parseAmount(raw);
      const [lo, hi] =
        metric === 'weight'
          ? LIMITS.weight
          : metric === 'body_fat_percent'
            ? LIMITS.body_fat_percent
            : LIMITS.circ;
      if (!(v >= lo && v <= hi)) {
        return setError(
          `${MEASUREMENT_LABELS[metric]}${side !== 'none' ? ` ${SIDE_LABELS[side]}` : ''}: от ${lo} до ${hi}`,
        );
      }
      out.push({
        metric,
        side,
        value: v,
        unit: metric === 'weight' ? 'kg' : metric === 'body_fat_percent' ? 'percent' : 'cm',
        ...(metric === 'body_fat_percent' ? { method } : {}),
      });
    }
    // Дата и время: сейчас или вчера в это же время.
    const at = day === 'today' ? new Date() : new Date(Date.now() - 86_400_000);
    setSaving(true);
    try {
      await saveMeasurement(
        account.actions,
        { measuredAt: at, values: out, note },
        data?.profile?.id ?? null,
      );
      router.back();
    } catch (e) {
      setError(e instanceof MeasurementError ? e.message : 'Не удалось сохранить замер');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Chips
        options={[
          { value: 'today', label: `Сегодня, ${today.slice(8)}.${today.slice(5, 7)}` },
          { value: 'yesterday', label: 'Вчера' },
        ]}
        value={day}
        onChange={setDay}
      />
      <Text style={t.caption}>
        Заполни только то, что измерил. Пустые поля не сохраняются и не считаются нулём.
      </Text>
      <Card title="Вес и состав тела">
        <Field
          label="Вес, кг"
          value={values['weight:none'] ?? ''}
          onChangeText={set('weight:none')}
          keyboardType="decimal-pad"
          hint={hint('weight:none', 'кг')}
        />
        <Field
          label="Процент жира, %"
          value={values['body_fat_percent:none'] ?? ''}
          onChangeText={set('body_fat_percent:none')}
          keyboardType="decimal-pad"
          hint={hint('body_fat_percent:none', '%')}
        />
        {values['body_fat_percent:none']?.trim() ? (
          <View style={{ gap: spacing.xxs }}>
            <Text style={t.label}>МЕТОД ИЗМЕРЕНИЯ</Text>
            <Chips options={options(BODY_FAT_METHOD_LABELS)} value={method} onChange={setMethod} />
          </View>
        ) : null}
      </Card>
      <Card title="Обхваты, см">
        {CIRCUMFERENCE_METRICS.map((m) =>
          PAIRED_METRICS.has(m) ? (
            (['left', 'right'] as const).map((side) => (
              <Field
                key={`${m}:${side}`}
                label={`${MEASUREMENT_LABELS[m]} ${SIDE_LABELS[side]}`}
                value={values[`${m}:${side}`] ?? ''}
                onChangeText={set(`${m}:${side}`)}
                keyboardType="decimal-pad"
                hint={hint(`${m}:${side}`, 'см')}
              />
            ))
          ) : (
            <Field
              key={m}
              label={MEASUREMENT_LABELS[m]}
              value={values[`${m}:none`] ?? ''}
              onChangeText={set(`${m}:none`)}
              keyboardType="decimal-pad"
              hint={hint(`${m}:none`, 'см')}
            />
          ),
        )}
      </Card>
      <Field
        label="Заметка"
        value={note}
        onChangeText={setNote}
        placeholder="Например: утром натощак"
      />
      <ErrorText>{error}</ErrorText>
      <Button label="Сохранить замер" onPress={() => void save()} loading={saving} />
      <Text style={t.caption}>
        Для замера вчерашним днём время сдвигается на сутки назад ({addDays(today, -1)}).
      </Text>
    </Screen>
  );
}
