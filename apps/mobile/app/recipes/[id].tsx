import { toLocalDate } from '@volt/calculations';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { getProfile } from '../../src/core/data/queries';
import { matchingAllergens } from '../../src/core/nutrition/allergens';
import {
  getFoodItem,
  getMealTypes,
  getRecipe,
  setFoodFavorite,
} from '../../src/core/nutrition/catalog';
import { logFood } from '../../src/core/nutrition/diary';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, Chips, ErrorText, Loading, Row, Screen } from '../../src/ui/components';
import {
  ALLERGEN_LABELS,
  fmt,
  RECIPE_DIFFICULTY_LABELS,
  RECIPE_TAG_LABELS,
} from '../../src/ui/labels';
import { NutrientTable } from '../../src/ui/nutrition';
import { colors, spacing, t } from '../../src/ui/theme';

export default function RecipeScreen() {
  const params = useLocalSearchParams<{ id: string; date?: string }>();
  const account = useAccount();
  const date = params.date ?? toLocalDate(new Date(), account.actions.timeZone);
  const [portions, setPortions] = useState(1);
  const [meal, setMeal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const { data } = useLiveQuery(
    async (db) => ({
      recipe: await getRecipe(db, params.id),
      meals: await getMealTypes(db),
      profile: await getProfile(db),
    }),
    [params.id],
  );
  if (!data) return <Loading />;
  const r = data.recipe;
  if (!r)
    return (
      <Screen edges={['bottom']}>
        <ErrorText>Рецепт не найден.</ErrorText>
      </Screen>
    );
  const defaultMeal =
    data.meals.find((m) => r.tags.includes(m.code as never))?.id ??
    data.meals[0]?.id ??
    'meal-lunch';
  const mealId = meal ?? defaultMeal;
  const conflicts = matchingAllergens(r.allergens, data.profile?.allergies ?? []);
  // Ингредиенты на выбранное число порций (рецепт рассчитан на r.servings).
  const k = portions / r.servings;

  const add = async () => {
    setError(null);
    try {
      const item = await getFoodItem(account.db, { kind: 'recipe', id: r.id });
      if (!item) throw new Error('Рецепт не найден');
      await logFood(account.actions, {
        item,
        amount: portions,
        unit: 'serving',
        mealTypeId: mealId,
        localDate: date,
      });
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось добавить');
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Text style={t.h2}>{r.title}</Text>
      {r.description ? <Text style={t.bodySecondary}>{r.description}</Text> : null}
      <Text style={t.caption}>
        {r.prepTimeMin} мин · {r.difficulty ? RECIPE_DIFFICULTY_LABELS[r.difficulty] : ''} ·{' '}
        {r.servings} порц. · готовое блюдо {r.nutrition.yieldG} г, порция {r.nutrition.servingG} г
      </Text>
      <Text style={t.caption}>{r.tags.map((x) => RECIPE_TAG_LABELS[x]).join(' · ')}</Text>
      {conflicts.length ? (
        <Text style={[t.bodyStrong, { color: colors.error }]}>
          Содержит аллергены из твоей анкеты: {conflicts.map((a) => ALLERGEN_LABELS[a]).join(', ')}
        </Text>
      ) : r.allergens.length ? (
        <Text style={t.caption}>
          Аллергены: {r.allergens.map((a) => ALLERGEN_LABELS[a]).join(', ')}
        </Text>
      ) : null}

      <Card title="В дневник">
        <Chips
          options={data.meals.map((m) => ({ value: m.id, label: m.name }))}
          value={mealId}
          onChange={setMeal}
        />
        <Row style={{ gap: spacing.sm, alignItems: 'center' }}>
          <Button
            compact
            kind="secondary"
            label="−"
            accessibilityHint="Меньше порций"
            onPress={() => setPortions((p) => Math.max(0.5, p - 0.5))}
          />
          <Text style={t.h3}>{String(portions).replace('.', ',')} порц.</Text>
          <Button
            compact
            kind="secondary"
            label="+"
            accessibilityHint="Больше порций"
            onPress={() => setPortions((p) => Math.min(10, p + 0.5))}
          />
        </Row>
        <Text style={t.body}>
          {fmt((r.nutrition.perServing.calories ?? 0) * portions, 0)} ккал · Б{' '}
          {fmt((r.nutrition.perServing.proteinG ?? 0) * portions)} · Ж{' '}
          {fmt((r.nutrition.perServing.fatG ?? 0) * portions)} · У{' '}
          {fmt((r.nutrition.perServing.carbsG ?? 0) * portions)}
        </Text>
        <ErrorText>{error}</ErrorText>
        {done ? (
          <Text style={[t.body, { color: colors.success }]} accessibilityLiveRegion="polite">
            Добавлено в дневник
          </Text>
        ) : (
          <Button label="Добавить в дневник" onPress={() => void add()} />
        )}
      </Card>
      <Button
        kind="ghost"
        label={r.isFavorite ? '★ В избранном' : '☆ В избранное'}
        onPress={() =>
          void setFoodFavorite(account.db, { kind: 'recipe', id: r.id }, !r.isFavorite).then(() =>
            account.store.bus.emit('local'),
          )
        }
      />

      <Card title={`Ингредиенты на ${String(portions).replace('.', ',')} порц.`}>
        {r.ingredients.map((i, idx) => (
          <Row key={idx} style={{ justifyContent: 'space-between' }}>
            <Text style={t.body}>
              {i.name}
              {i.optional ? ' (по желанию)' : ''}
            </Text>
            <Text style={t.bodySecondary}>{Math.round(i.grams * k)} г</Text>
          </Row>
        ))}
      </Card>
      <Card title="Приготовление">
        {r.steps.map((s, idx) => (
          <View key={idx} style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Text style={[t.bodyStrong, { color: colors.primary }]}>{idx + 1}</Text>
            <Text style={[t.body, { flex: 1 }]}>{s}</Text>
          </View>
        ))}
      </Card>
      {r.substitutions.length ? (
        <Card title="Замены">
          {r.substitutions.map((s) => (
            <Text key={s} style={t.body}>
              • {s}
            </Text>
          ))}
        </Card>
      ) : null}
      <Card>
        <NutrientTable title="На порцию" n={r.nutrition.perServing} />
        <NutrientTable title="На 100 г готового блюда" n={r.nutrition.per100g} />
        <Text style={t.caption}>
          Рассчитано по ингредиентам (справочные значения) и выходу готового блюда. Фактическая
          ценность зависит от продуктов и способа приготовления.
        </Text>
        {r.nutrition.missingProductIds.length ? (
          <Text style={[t.caption, { color: colors.warning }]}>
            Для части ингредиентов нет данных — значения неполные.
          </Text>
        ) : null}
      </Card>
      <Button
        kind="ghost"
        label="Назад к дневнику"
        onPress={() => router.dismissTo('/(tabs)/nutrition')}
      />
    </Screen>
  );
}
