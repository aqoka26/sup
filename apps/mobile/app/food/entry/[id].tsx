import { toLocalDate } from '@volt/calculations';
import type { FoodUnit } from '@volt/types';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { getFoodItem, getMealTypes } from '../../../src/core/nutrition/catalog';
import {
  copyEntry,
  deleteEntry,
  getEntry,
  moveEntry,
  refOfEntry,
  unitsFor,
  updateEntryAmount,
  type EntryUnit,
} from '../../../src/core/nutrition/diary';
import { useAccount, useLiveQuery } from '../../../src/state/AppProvider';
import { AmountEditor, parseAmount } from '../../../src/ui/AmountEditor';
import {
  Button,
  Card,
  Chips,
  ErrorText,
  Field,
  Loading,
  Row,
  Screen,
} from '../../../src/ui/components';
import { fmt } from '../../../src/ui/labels';
import { formatLocalDate, NutrientTable } from '../../../src/ui/nutrition';
import { spacing, t } from '../../../src/ui/theme';

/** Редактирование записи дневника: количество, приём пищи, перенос и копирование, удаление. */
export default function EntryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const [unit, setUnit] = useState<EntryUnit | null>(null);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const { data } = useLiveQuery(
    async (db) => {
      const entry = await getEntry(db, id);
      const ref = entry ? refOfEntry(entry) : null;
      return {
        entry,
        item: ref ? await getFoodItem(db, ref) : null,
        meals: await getMealTypes(db),
      };
    },
    [id],
  );
  const entry = data?.entry ?? null;

  useEffect(() => {
    if (!entry || unit) return;
    setUnit(entry.unit);
    setAmount(String(entry.amount).replace('.', ','));
  }, [entry, unit]);

  if (!data) return <Loading />;
  if (!entry || !unit)
    return (
      <Screen edges={['bottom']}>
        <Text style={t.body}>Запись удалена.</Text>
        <Button label="Назад" onPress={() => router.back()} />
      </Screen>
    );

  const run = async (fn: () => Promise<unknown>, back = false) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
      if (back) router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить');
    } finally {
      setBusy(false);
    }
  };

  const value = parseAmount(amount);
  const units: EntryUnit[] =
    data.item && unit !== 'kcal_quick' ? unitsFor(data.item) : [entry.unit];

  return (
    <Screen edges={['bottom']}>
      <Text style={t.h2}>{entry.name}</Text>
      <Text style={t.bodySecondary}>
        {fmt(entry.calories, 0)} ккал · Б {fmt(entry.proteinG)} · Ж {fmt(entry.fatG)} · У{' '}
        {fmt(entry.carbsG)}
        {entry.isEstimate ? ' · оценка' : ''}
      </Text>
      <Card title="Количество">
        {unit === 'kcal_quick' ? (
          <Field
            label="Калории"
            value={amount}
            onChangeText={setAmount}
            keyboardType="number-pad"
          />
        ) : (
          <AmountEditor
            units={units as FoodUnit[]}
            unit={unit}
            onUnit={(u) => {
              setUnit(u);
              setAmount(u === 'serving' ? '1' : '100');
            }}
            amount={amount}
            onAmount={setAmount}
            servingSize={data.item?.servingSize ?? null}
            servingLabel={data.item?.servingLabel ?? null}
            baseUnit={data.item?.baseUnit ?? 'g'}
          />
        )}
        <Button
          label="Сохранить количество"
          loading={busy}
          disabled={!(value > 0)}
          onPress={() =>
            void run(() => updateEntryAmount(account.actions, entry.id, value, unit), true)
          }
        />
      </Card>
      <Card title="Приём пищи">
        <Chips
          options={data.meals.map((m) => ({ value: m.id, label: m.name }))}
          value={entry.mealTypeId}
          onChange={(m) => void run(() => moveEntry(account.actions, entry.id, { mealTypeId: m }))}
        />
        <Text style={t.caption}>Дата: {formatLocalDate(entry.localDate, today)}</Text>
        <Row style={{ gap: spacing.sm, flexWrap: 'wrap' }}>
          {entry.localDate !== today ? (
            <Button
              compact
              kind="secondary"
              label="Перенести на сегодня"
              onPress={() =>
                void run(() => moveEntry(account.actions, entry.id, { localDate: today }), true)
              }
            />
          ) : null}
          <Button
            compact
            kind="secondary"
            label="Копировать на сегодня"
            onPress={() =>
              void run(
                () =>
                  copyEntry(account.actions, entry.id, {
                    localDate: today,
                    mealTypeId: entry.mealTypeId,
                  }),
                true,
              )
            }
          />
        </Row>
      </Card>
      <ErrorText>{error}</ErrorText>
      <Button
        kind="danger"
        label="Удалить запись"
        onPress={() => void run(() => deleteEntry(account.actions, entry.id), true)}
      />
      <Card>
        <NutrientTable title="В этой записи" n={entry} />
      </Card>
    </Screen>
  );
}
