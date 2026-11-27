import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import Slider from '@react-native-community/slider';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { Button, Card, Chip, Empty, Input, Screen } from '@/components/ui';
import { decodeDraft } from '@/lib/foodDraft';
import { scaleMacros } from '@/lib/nutrition';
import { MEAL_LABELS, useApp, type Meal } from '@/store/AppStore';
import { colors, font, spacing } from '@/theme';

function defaultMeal(): Meal {
  const h = new Date().getHours();
  if (h < 11) return 'breakfast';
  if (h < 16) return 'lunch';
  if (h < 21) return 'dinner';
  return 'snack';
}

function MacroTile({ label, value, color, unit = 'г' }: { label: string; value: number; color: string; unit?: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 2 }}>
      <Text style={[font.number, { color, fontSize: 24 }]}>{value}</Text>
      <Text style={font.caption}>
        {label}, {unit}
      </Text>
    </View>
  );
}

export default function AddFoodScreen() {
  const params = useLocalSearchParams<{ draft?: string; meal?: Meal }>();
  const draft = decodeDraft(params.draft);
  const { addFood } = useApp();
  const [grams, setGrams] = useState(Math.round(draft?.defaultGrams ?? 100));
  const [meal, setMeal] = useState<Meal>(params.meal ?? defaultMeal());
  const [name, setName] = useState(draft?.name ?? '');
  const [manual, setManual] = useState(draft?.per100g ?? { calories: 0, protein: 0, fats: 0, carbs: 0 });

  if (!draft) return <Empty icon="alert-circle-outline" text="Нет данных о продукте" />;

  const editable = draft.source === 'manual' || draft.source === 'ai_vision';
  const portion = scaleMacros(manual, grams);

  const save = () => {
    addFood({
      meal,
      name: name.trim() || draft.name,
      barcode: draft.barcode ?? null,
      grams,
      source: draft.source,
      ...portion,
    });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    router.dismissTo('/nutrition');
  };

  return (
    <Screen edges={['bottom']}>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        {draft.imageUrl ? <Image source={{ uri: draft.imageUrl }} style={{ width: 64, height: 64, borderRadius: 12 }} /> : null}
        <View style={{ flex: 1, gap: 4 }}>
          <TextInput value={name} onChangeText={setName} style={[font.h2, { padding: 0 }]} multiline />
          <Text style={font.caption}>
            {[draft.brand, draft.barcode && `EAN ${draft.barcode}`].filter(Boolean).join(' · ') ||
              (draft.source === 'ai_vision' ? 'Распознано ИИ по фото' : 'Свой продукт')}
          </Text>
          {draft.confidence ? (
            <Text style={[font.caption, { color: draft.confidence === 'high' ? colors.accent : colors.fats }]}>
              Точность оценки: {draft.confidence === 'high' ? 'высокая' : draft.confidence === 'medium' ? 'средняя' : 'низкая'}
            </Text>
          ) : null}
        </View>
      </Card>

      <Card>
        <Text style={font.overline}>Порция</Text>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
          <TextInput
            value={String(grams)}
            keyboardType="number-pad"
            onChangeText={(t) => setGrams(Math.min(3000, parseInt(t, 10) || 0))}
            style={[font.hero, { padding: 0, minWidth: 80 }]}
          />
          <Text style={font.h2}>г</Text>
        </View>
        <Slider
          minimumValue={5}
          maximumValue={1000}
          step={5}
          value={Math.min(grams, 1000)}
          onValueChange={(v) => setGrams(Math.round(v))}
          onSlidingComplete={() => void Haptics.selectionAsync()}
          minimumTrackTintColor={colors.accent}
          maximumTrackTintColor={colors.track}
          thumbTintColor={colors.accent}
        />
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          {[50, 100, 150, 200, 300].map((g) => (
            <Chip key={g} label={`${g} г`} active={grams === g} onPress={() => setGrams(g)} />
          ))}
        </View>
      </Card>

      <Card>
        <Text style={font.overline}>КБЖУ порции</Text>
        <View style={{ flexDirection: 'row' }}>
          <MacroTile label="Ккал" value={portion.calories} color={colors.accent} unit="" />
          <MacroTile label="Белки" value={portion.protein} color={colors.protein} />
          <MacroTile label="Жиры" value={portion.fats} color={colors.fats} />
          <MacroTile label="Углев." value={portion.carbs} color={colors.carbs} />
        </View>
        <Text style={font.caption}>
          На 100 г: {manual.calories} ккал · Б {manual.protein} · Ж {manual.fats} · У {manual.carbs}
        </Text>
      </Card>

      {editable ? (
        <Card>
          <Text style={font.overline}>Уточнить на 100 г</Text>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {(['calories', 'protein', 'fats', 'carbs'] as const).map((k) => (
              <Input
                key={k}
                label={{ calories: 'Ккал', protein: 'Б', fats: 'Ж', carbs: 'У' }[k]}
                keyboardType="decimal-pad"
                value={String(manual[k])}
                onChangeText={(t) => setManual((m) => ({ ...m, [k]: parseFloat(t.replace(',', '.')) || 0 }))}
              />
            ))}
          </View>
        </Card>
      ) : null}

      <Card>
        <Text style={font.overline}>Приём пищи</Text>
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
          {(Object.keys(MEAL_LABELS) as Meal[]).map((m) => (
            <Chip key={m} label={MEAL_LABELS[m]} active={meal === m} onPress={() => setMeal(m)} />
          ))}
        </View>
      </Card>

      <Button title={`Добавить в ${MEAL_LABELS[meal].toLowerCase()}`} icon="add-circle" onPress={save} disabled={grams <= 0} />
    </Screen>
  );
}
