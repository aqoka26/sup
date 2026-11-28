import { toLocalDate } from '@volt/calculations';
import type { FoodUnit } from '@volt/types';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { getProfile } from '../../src/core/data/queries';
import { matchingAllergens } from '../../src/core/nutrition/allergens';
import {
  getFoodItem,
  getMealTypes,
  parseFoodKey,
  setFoodFavorite,
} from '../../src/core/nutrition/catalog';
import { entryNutrients, logFood, unitsFor } from '../../src/core/nutrition/diary';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { AmountEditor, parseAmount } from '../../src/ui/AmountEditor';
import { Button, Card, Chips, ErrorText, Loading, Screen } from '../../src/ui/components';
import { ALLERGEN_LABELS, fmt, OFF_ATTRIBUTION } from '../../src/ui/labels';
import { FoodSourceNote, NutrientTable, formatLocalDate } from '../../src/ui/nutrition';
import { colors, t } from '../../src/ui/theme';

/** Добавление продукта, своего продукта или порции рецепта в дневник. */
export default function FoodItemScreen() {
  const params = useLocalSearchParams<{
    key: string;
    meal?: string;
    date?: string;
    stale?: string;
  }>();
  const account = useAccount();
  const ref = parseFoodKey(params.key ?? '');
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const date = params.date ?? today;
  const [meal, setMeal] = useState(params.meal ?? 'meal-breakfast');
  const [unit, setUnit] = useState<FoodUnit | null>(null);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const { data } = useLiveQuery(
    async (db) => ({
      item: ref ? await getFoodItem(db, ref) : null,
      meals: await getMealTypes(db),
      profile: await getProfile(db),
    }),
    [params.key],
  );
  const item = data?.item ?? null;

  useEffect(() => {
    if (!item || unit) return;
    const u: FoodUnit = item.servingSize ? 'serving' : item.baseUnit;
    setUnit(u);
    setAmount(u === 'serving' ? '1' : '100');
  }, [item, unit]);

  if (!data || !unit) return <Loading />;
  if (!item)
    return (
      <Screen edges={['bottom']}>
        <ErrorText>Продукт не найден на устройстве.</ErrorText>
        <Button label="Назад" onPress={() => router.back()} />
      </Screen>
    );

  const value = parseAmount(amount);
  let preview: ReturnType<typeof entryNutrients> | null = null;
  let previewError: string | null = null;
  try {
    preview = entryNutrients(item, value, unit);
  } catch (e) {
    previewError = e instanceof Error ? e.message : 'Некорректное количество';
  }
  const conflicts = matchingAllergens(item.allergens, data.profile?.allergies ?? []);

  const save = async () => {
    setError(null);
    setSaving(true);
    try {
      await logFood(account.actions, {
        item,
        amount: value,
        unit,
        mealTypeId: meal,
        localDate: date,
      });
      router.dismissTo('/(tabs)/nutrition');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось добавить');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Text style={t.h2}>{item.name}</Text>
      {item.brand ? <Text style={t.bodySecondary}>{item.brand}</Text> : null}
      {params.stale === '1' ? (
        <Text style={[t.caption, { color: colors.warning }]}>
          Внешняя база сейчас недоступна — показаны сохранённые ранее данные.
        </Text>
      ) : null}
      {conflicts.length ? (
        <Text style={[t.bodyStrong, { color: colors.error }]} accessibilityLiveRegion="polite">
          Содержит аллергены из твоей анкеты: {conflicts.map((a) => ALLERGEN_LABELS[a]).join(', ')}
        </Text>
      ) : null}
      <Card>
        <AmountEditor
          units={unitsFor(item)}
          unit={unit}
          onUnit={(u) => {
            setUnit(u);
            setAmount(u === 'serving' ? '1' : '100');
          }}
          amount={amount}
          onAmount={setAmount}
          servingSize={item.servingSize}
          servingLabel={item.servingLabel}
          baseUnit={item.baseUnit}
        />
        {preview ? (
          <Text style={t.h3} accessibilityLiveRegion="polite">
            {fmt(preview.calories, 0)} ккал · Б {fmt(preview.proteinG)} · Ж {fmt(preview.fatG)} · У{' '}
            {fmt(preview.carbsG)}
          </Text>
        ) : (
          <ErrorText>{previewError}</ErrorText>
        )}
      </Card>
      <Chips
        options={data.meals.map((m) => ({ value: m.id, label: m.name }))}
        value={meal}
        onChange={setMeal}
      />
      <Text style={t.caption}>Дата: {formatLocalDate(date, today)}</Text>
      <ErrorText>{error}</ErrorText>
      <Button
        label="Добавить в дневник"
        onPress={() => void save()}
        loading={saving}
        disabled={!preview}
      />
      <Button
        kind="ghost"
        label={item.isFavorite ? '★ В избранном' : '☆ В избранное'}
        onPress={() =>
          void setFoodFavorite(account.db, item.ref, !item.isFavorite).then(() =>
            account.store.bus.emit('local'),
          )
        }
      />
      {item.ref.kind === 'recipe' ? (
        <Button
          kind="ghost"
          label="Открыть рецепт"
          onPress={() =>
            router.push({ pathname: '/recipes/[id]', params: { id: item.ref.id, date } })
          }
        />
      ) : null}
      {item.ref.kind === 'user_product' ? (
        <Button
          kind="ghost"
          label="Изменить продукт"
          onPress={() =>
            router.push({ pathname: '/food/product-form', params: { id: item.ref.id } })
          }
        />
      ) : null}
      <Card>
        <NutrientTable title={item.baseUnit === 'ml' ? 'На 100 мл' : 'На 100 г'} n={item.per100} />
        <FoodSourceNote item={item} />
        {item.ingredientsText ? (
          <Text style={t.caption}>Состав: {item.ingredientsText}</Text>
        ) : null}
        {item.source === 'open_food_facts' ? (
          <Text style={t.caption}>{OFF_ATTRIBUTION}</Text>
        ) : null}
      </Card>
    </Screen>
  );
}
