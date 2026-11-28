import { RECIPE_TAGS, type RecipeTag } from '@volt/types';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import { getProfile } from '../../src/core/data/queries';
import { allergenCodesFromText } from '../../src/core/nutrition/allergens';
import { listRecipes } from '../../src/core/nutrition/catalog';
import { recentFoods } from '../../src/core/nutrition/diary';
import { useLiveQuery } from '../../src/state/AppProvider';
import { Chips, Field, Screen } from '../../src/ui/components';
import { fmt, RECIPE_TAG_LABELS } from '../../src/ui/labels';
import { listItemStyle } from '../../src/ui/nutrition';
import { colors, t } from '../../src/ui/theme';

type Extra = 'fav' | 'safe' | 'have';

/** Книга рецептов: фильтры по цели, приёму пищи, времени, аллергиям и доступным продуктам. */
export default function Recipes() {
  const params = useLocalSearchParams<{ date?: string }>();
  const [query, setQuery] = useState('');
  const [tags, setTags] = useState<RecipeTag[]>([]);
  const [extra, setExtra] = useState<Extra[]>(['safe']);

  const { data } = useLiveQuery(
    async (db) => {
      const profile = await getProfile(db);
      const allergens = allergenCodesFromText(profile?.allergies ?? []);
      // «Из того, что есть»: продукты, которые пользователь недавно ел или отметил избранными.
      const have = extra.includes('have')
        ? (await recentFoods(db, 100)).filter((f) => f.ref.kind === 'product').map((f) => f.ref.id)
        : undefined;
      const list = await listRecipes(db, {
        query,
        tags,
        favoritesOnly: extra.includes('fav'),
        ...(extra.includes('safe') && allergens.length ? { excludeAllergens: allergens } : {}),
        ...(have ? { availableProductIds: [...have, 'p_salt', 'p_water'], minCoverage: 0.6 } : {}),
      });
      return { list, hasAllergies: allergens.length > 0 };
    },
    [query, tags, extra],
  );

  const toggle = <T,>(arr: T[], v: T) =>
    arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];

  return (
    <Screen edges={['bottom']}>
      <Field
        label="Поиск рецепта"
        value={query}
        onChangeText={setQuery}
        placeholder="Например: сырники, курица"
      />
      <Chips
        multiple
        options={[
          { value: 'fav', label: 'Избранное' },
          ...(data?.hasAllergies ? [{ value: 'safe' as const, label: 'Без моих аллергенов' }] : []),
          { value: 'have', label: 'Из того, что ем' },
        ]}
        value={extra}
        onChange={(v) => setExtra((s) => toggle(s, v))}
      />
      <Chips
        multiple
        options={RECIPE_TAGS.map((tag) => ({ value: tag, label: RECIPE_TAG_LABELS[tag] }))}
        value={tags}
        onChange={(v) => setTags((s) => toggle(s, v))}
      />
      <Text style={t.caption}>Найдено: {data?.list.length ?? 0}</Text>
      {data?.list.length === 0 ? (
        <Text style={t.bodySecondary}>Ничего не нашлось — сними часть фильтров.</Text>
      ) : null}
      {data?.list.map((r) => (
        <Pressable
          key={r.id}
          accessibilityRole="button"
          accessibilityLabel={r.title}
          onPress={() =>
            router.push({
              pathname: '/recipes/[id]',
              params: { id: r.id, ...(params.date ? { date: params.date } : {}) },
            })
          }
          style={listItemStyle}
        >
          <Text style={t.body}>
            {r.title}
            {r.isFavorite ? <Text style={{ color: colors.primary }}> ★</Text> : null}
          </Text>
          <Text style={t.caption}>
            {r.prepTimeMin} мин · {fmt(r.nutrition.perServing.calories, 0)} ккал/порция · Б{' '}
            {fmt(r.nutrition.perServing.proteinG, 0)} Ж {fmt(r.nutrition.perServing.fatG, 0)} У{' '}
            {fmt(r.nutrition.perServing.carbsG, 0)}
          </Text>
        </Pressable>
      ))}
    </Screen>
  );
}
