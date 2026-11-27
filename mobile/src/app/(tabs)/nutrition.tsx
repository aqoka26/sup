import React, { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { Button, Card, Chip, ChipRow, Screen, SectionTitle } from '@/components/ui';
import { MacroBar } from '@/components/charts';
import { RECIPES, RECIPE_FILTERS, type RecipeTag } from '@/data/recipes';
import { encodeDraft, perHundredFromPortion } from '@/lib/foodDraft';
import { pickImage, recognizeFood } from '@/lib/photo';
import { sumMacros } from '@/lib/nutrition';
import { MEAL_LABELS, useApp, type Meal } from '@/store/AppStore';
import { colors, font, spacing } from '@/theme';

const MEAL_ICONS: Record<Meal, React.ComponentProps<typeof Ionicons>['name']> = {
  breakfast: 'sunny-outline',
  lunch: 'restaurant-outline',
  dinner: 'moon-outline',
  snack: 'cafe-outline',
};

export default function NutritionScreen() {
  const { foodToday, consumed, targets, removeFood, coachContext } = useApp();
  const [filter, setFilter] = useState<RecipeTag | 'all'>('all');
  const [busy, setBusy] = useState(false);

  const recipes = RECIPES.filter((r) => filter === 'all' || r.tags.includes(filter));

  const photoFood = async () => {
    const uri = await pickImage('camera');
    if (!uri) return;
    setBusy(true);
    try {
      const est = await recognizeFood(uri, coachContext());
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      router.push({
        pathname: '/add-food',
        params: {
          draft: encodeDraft({
            name: est.name,
            per100g: perHundredFromPortion(est, est.portion_grams),
            defaultGrams: est.portion_grams,
            source: 'ai_vision',
            confidence: est.confidence,
          }),
        },
      });
    } catch (e) {
      Alert.alert('Не получилось', e instanceof Error ? e.message : 'Попробуй ещё раз');
    } finally {
      setBusy(false);
    }
  };

  const manual = (meal: Meal) =>
    router.push({
      pathname: '/add-food',
      params: {
        meal,
        draft: encodeDraft({ name: 'Свой продукт', per100g: { calories: 0, protein: 0, fats: 0, carbs: 0 }, defaultGrams: 100, source: 'manual' }),
      },
    });

  return (
    <Screen>
      <Text style={font.h1}>Питание</Text>

      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <Button title="Сканер" icon="barcode-outline" onPress={() => router.push('/scanner')} style={{ flex: 1 }} />
        <Button title="Фото блюда" icon="camera-outline" variant="secondary" onPress={photoFood} loading={busy} style={{ flex: 1 }} />
      </View>
      {busy ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <ActivityIndicator color={colors.accent} />
          <Text style={font.caption}>Gemini Vision считает КБЖУ…</Text>
        </View>
      ) : null}

      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <Text style={font.overline}>Сегодня</Text>
          <Text style={font.caption}>
            <Text style={[font.h2, { color: colors.accent }]}>{consumed.calories}</Text> / {targets.calories} ккал
          </Text>
        </View>
        <MacroBar label="Белки" value={consumed.protein} goal={targets.protein} color={colors.protein} />
        <MacroBar label="Жиры" value={consumed.fats} goal={targets.fats} color={colors.fats} />
        <MacroBar label="Углеводы" value={consumed.carbs} goal={targets.carbs} color={colors.carbs} />
      </Card>

      {(Object.keys(MEAL_LABELS) as Meal[]).map((meal) => {
        const items = foodToday.filter((f) => f.meal === meal);
        const total = sumMacros(items);
        return (
          <Card key={meal}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Ionicons name={MEAL_ICONS[meal]} size={20} color={colors.accent} />
              <Text style={[font.h3, { flex: 1 }]}>{MEAL_LABELS[meal]}</Text>
              <Text style={font.caption}>{total.calories} ккал</Text>
              <Pressable onPress={() => manual(meal)} hitSlop={10}>
                <Ionicons name="add-circle" size={26} color={colors.accent} />
              </Pressable>
            </View>
            {items.map((f) => (
              <Pressable
                key={f.id}
                onLongPress={() =>
                  Alert.alert('Удалить запись?', f.name, [
                    { text: 'Отмена' },
                    { text: 'Удалить', style: 'destructive', onPress: () => removeFood(f.id) },
                  ])
                }
                style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={font.body} numberOfLines={1}>
                    {f.name}
                  </Text>
                  <Text style={font.caption}>
                    {f.grams} г · <Text style={{ color: colors.protein }}>Б {f.protein}</Text> ·{' '}
                    <Text style={{ color: colors.fats }}>Ж {f.fats}</Text> · <Text style={{ color: colors.carbs }}>У {f.carbs}</Text>
                  </Text>
                </View>
                <Text style={[font.h3, { marginLeft: spacing.sm }]}>{f.calories}</Text>
              </Pressable>
            ))}
          </Card>
        );
      })}
      <Text style={[font.caption, { textAlign: 'center' }]}>Долгое нажатие на запись — удалить</Text>

      <SectionTitle title="ПП-рецепты" />
      <ChipRow>
        {RECIPE_FILTERS.map((f) => (
          <Chip key={f.id} label={f.label} active={filter === f.id} onPress={() => setFilter(f.id)} />
        ))}
      </ChipRow>
      {recipes.map((r) => {
        const portion = Math.round((r.per100g.calories * r.portionGrams) / 100);
        return (
          <Card key={r.id} onPress={() => router.push({ pathname: '/recipe/[id]', params: { id: r.id } })}>
            <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
              <Text style={{ fontSize: 40 }}>{r.emoji}</Text>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={font.h3}>{r.title}</Text>
                <Text style={font.caption}>
                  ⏱ {r.timeMin} мин · {portion} ккал/порция · Б {Math.round((r.per100g.protein * r.portionGrams) / 100)} г
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} />
            </View>
          </Card>
        );
      })}
    </Screen>
  );
}
