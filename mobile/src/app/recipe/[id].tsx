import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Button, Card, Chip, Empty, Screen } from '@/components/ui';
import { RECIPE_FILTERS, recipeById } from '@/data/recipes';
import { scaleMacros } from '@/lib/nutrition';
import { MEAL_LABELS, useApp, type Meal } from '@/store/AppStore';
import { colors, font, spacing } from '@/theme';

const TAG_LABEL = Object.fromEntries(RECIPE_FILTERS.map((f) => [f.id, f.label]));

function MacroRow({ title, m }: { title: string; m: { calories: number; protein: number; fats: number; carbs: number } }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={font.overline}>{title}</Text>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={[font.h2, { color: colors.accent }]}>{m.calories} ккал</Text>
        <Text style={[font.h3, { color: colors.protein }]}>Б {m.protein}</Text>
        <Text style={[font.h3, { color: colors.fats }]}>Ж {m.fats}</Text>
        <Text style={[font.h3, { color: colors.carbs }]}>У {m.carbs}</Text>
      </View>
    </View>
  );
}

export default function RecipeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const recipe = recipeById(String(id));
  const { addFood } = useApp();
  const [meal, setMeal] = useState<Meal>('lunch');
  const [added, setAdded] = useState(false);
  if (!recipe) return <Empty icon="alert-circle-outline" text="Рецепт не найден" />;

  const portion = scaleMacros(recipe.per100g, recipe.portionGrams);

  const addToDiary = () => {
    addFood({ meal, name: recipe.title, barcode: null, grams: recipe.portionGrams, source: 'recipe', ...portion });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setAdded(true);
  };

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: recipe.title }} />
      <View style={{ alignItems: 'center', gap: spacing.sm }}>
        <Text style={{ fontSize: 72 }}>{recipe.emoji}</Text>
        <Text style={[font.h1, { textAlign: 'center' }]}>{recipe.title}</Text>
        <Text style={font.caption}>
          ⏱ {recipe.timeMin} мин · порция {recipe.portionGrams} г
        </Text>
        <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
          {recipe.tags.map((t) => (
            <View key={t} style={{ borderColor: colors.accent, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
              <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '700' }}>{TAG_LABEL[t]}</Text>
            </View>
          ))}
        </View>
      </View>

      <Card>
        <MacroRow title="На порцию" m={portion} />
        <MacroRow title="На 100 г" m={recipe.per100g} />
      </Card>

      <Card>
        <Text style={font.overline}>Ингредиенты</Text>
        {recipe.ingredients.map((i) => (
          <View key={i.name} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={[font.body, { flex: 1 }]}>{i.name}</Text>
            <Text style={[font.body, { color: colors.textSecondary }]}>{i.amount}</Text>
          </View>
        ))}
      </Card>

      <Card>
        <Text style={font.overline}>Приготовление</Text>
        {recipe.steps.map((s, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: spacing.md }}>
            <Text style={{ color: colors.accent, fontWeight: '900', fontSize: 16, width: 20 }}>{i + 1}</Text>
            <Text style={[font.body, { flex: 1 }]}>{s}</Text>
          </View>
        ))}
      </Card>

      <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
        {(Object.keys(MEAL_LABELS) as Meal[]).map((m) => (
          <Chip key={m} label={MEAL_LABELS[m]} active={meal === m} onPress={() => setMeal(m)} />
        ))}
      </View>
      {added ? (
        <Button title="Добавлено ✓ — к дневнику" variant="secondary" onPress={() => router.dismissTo('/nutrition')} />
      ) : (
        <Button title="Добавить в дневник в 1 клик" icon="flash" onPress={addToDiary} />
      )}
    </Screen>
  );
}
