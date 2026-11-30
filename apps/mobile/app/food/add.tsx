import { toLocalDate } from '@volt/calculations';
import type { FoodProduct } from '@volt/types';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import { describeError } from '../../src/core/api/client';
import {
  cacheProduct,
  foodKey,
  getMealTypes,
  listFavoriteFoods,
  listUserProducts,
  searchFoods,
  searchRemoteProducts,
  type FoodItem,
} from '../../src/core/nutrition/catalog';
import { listSavedMeals, logSavedMeal, recentFoods } from '../../src/core/nutrition/diary';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Chips, ErrorText, Field, Row, Screen } from '../../src/ui/components';
import { CATEGORY_LABELS, fmt, options } from '../../src/ui/labels';
import { FoodRow, listItemStyle } from '../../src/ui/nutrition';
import { spacing, t } from '../../src/ui/theme';

type Tab = 'recent' | 'favorites' | 'mine' | 'saved' | 'catalog';
const TABS = [
  { value: 'recent', label: 'Недавние' },
  { value: 'favorites', label: 'Избранное' },
  { value: 'mine', label: 'Мои продукты' },
  { value: 'saved', label: 'Блюда' },
  { value: 'catalog', label: 'Каталог' },
] as const satisfies readonly { value: Tab; label: string }[];

export default function AddFood() {
  const params = useLocalSearchParams<{ meal?: string; date?: string }>();
  const account = useAccount();
  const date = params.date ?? toLocalDate(new Date(), account.actions.timeZone);
  const [meal, setMeal] = useState(params.meal ?? 'meal-breakfast');
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<Tab>('recent');
  const [category, setCategory] = useState<string>('');
  const [remote, setRemote] = useState<FoodProduct[] | null>(null);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data } = useLiveQuery(
    async (db) => {
      const meals = await getMealTypes(db);
      if (query.trim()) return { meals, items: await searchFoods(db, query), saved: [] };
      if (tab === 'recent') return { meals, items: await recentFoods(db, 30), saved: [] };
      if (tab === 'favorites') return { meals, items: await listFavoriteFoods(db), saved: [] };
      if (tab === 'mine') {
        const ids = new Set((await listUserProducts(db)).map((p) => p.id));
        const items = (await searchFoods(db, '', { limit: 500, includeRecipes: false })).filter(
          (i) => i.ref.kind === 'user_product' && ids.has(i.ref.id),
        );
        return { meals, items, saved: [] };
      }
      if (tab === 'saved') return { meals, items: [], saved: await listSavedMeals(db) };
      const items = (
        await searchFoods(db, '', {
          limit: 300,
          includeRecipes: false,
          ...(category ? { category: category as FoodItem['category'] & string } : {}),
        })
      ).filter((i) => i.ref.kind === 'product');
      return { meals, items, saved: [] };
    },
    [query, tab, category],
  );

  const open = (item: FoodItem) =>
    router.push({ pathname: '/food/item', params: { key: foodKey(item.ref), meal, date } });

  const searchCloud = async () => {
    setError(null);
    setRemoteBusy(true);
    try {
      setRemote(await searchRemoteProducts(account.api, query.trim()));
    } catch (e) {
      setError(describeError(e));
    } finally {
      setRemoteBusy(false);
    }
  };

  const pickRemote = async (p: FoodProduct) => {
    await cacheProduct(account.db, p);
    router.push({ pathname: '/food/item', params: { key: `product:${p.id}`, meal, date } });
  };

  const addSaved = async (id: string) => {
    setError(null);
    try {
      await logSavedMeal(account.actions, id, { localDate: date, mealTypeId: meal });
      router.back();
    } catch (e) {
      setError(describeError(e));
    }
  };

  const localIds = new Set(data?.items.map((i) => i.ref.id));

  return (
    <Screen edges={['bottom']}>
      <Chips
        options={(data?.meals ?? []).map((m) => ({ value: m.id, label: m.name }))}
        value={meal}
        onChange={setMeal}
      />
      <Field
        label="Поиск продукта или рецепта"
        value={query}
        onChangeText={(v) => {
          setQuery(v);
          setRemote(null);
        }}
        placeholder="Например: творог, гречка, овсянка"
      />
      <Row style={{ gap: spacing.sm, flexWrap: 'wrap' }}>
        <Button
          compact
          label="Сканировать"
          onPress={() => router.push({ pathname: '/food/scan', params: { meal, date } })}
        />
        <Button
          compact
          kind="secondary"
          label="Фото (ИИ)"
          onPress={() => router.push({ pathname: '/food/photo', params: { meal, date } })}
        />
        <Button
          compact
          kind="secondary"
          label="Быстро ккал"
          onPress={() => router.push({ pathname: '/food/quick', params: { meal, date } })}
        />
        <Button
          compact
          kind="secondary"
          label="Свой продукт"
          onPress={() =>
            router.push({ pathname: '/food/product-form', params: { name: query.trim() } })
          }
        />
      </Row>
      {!query.trim() ? <Chips options={TABS} value={tab} onChange={setTab} /> : null}
      {!query.trim() && tab === 'catalog' ? (
        <Chips
          options={[{ value: '', label: 'Все' }, ...options(CATEGORY_LABELS)]}
          value={category}
          onChange={setCategory}
        />
      ) : null}
      <ErrorText>{error}</ErrorText>

      {data?.items.map((item) => (
        <FoodRow key={foodKey(item.ref)} item={item} onPress={() => open(item)} />
      ))}

      {data && !query.trim() && data.items.length === 0 && tab !== 'saved' ? (
        <Text style={t.bodySecondary}>
          {tab === 'recent'
            ? 'Недавних продуктов пока нет — найди продукт поиском или отсканируй штрихкод.'
            : tab === 'favorites'
              ? 'Отмечай продукты звёздочкой, чтобы они были здесь.'
              : tab === 'mine'
                ? 'Своих продуктов пока нет.'
                : 'Каталог ещё не загружен: нужна сеть при первом запуске.'}
        </Text>
      ) : null}

      {tab === 'saved' && !query.trim()
        ? (data?.saved ?? []).map((m) => (
            <Pressable
              key={m.id}
              accessibilityRole="button"
              accessibilityLabel={`Добавить блюдо ${m.name}`}
              onPress={() => void addSaved(m.id)}
              style={listItemStyle}
            >
              <Text style={t.body}>{m.name}</Text>
              <Text style={t.caption}>
                {m.items.length} поз. ·{' '}
                {fmt(
                  m.items.reduce((s, i) => s + (i.nutrients.calories ?? 0), 0),
                  0,
                )}{' '}
                ккал
              </Text>
            </Pressable>
          ))
        : null}
      {tab === 'saved' && !query.trim() && data?.saved.length === 0 ? (
        <Text style={t.bodySecondary}>
          Сохраняй приём пищи кнопкой «Сохранить блюдо» в дневнике, чтобы добавлять его одним
          нажатием.
        </Text>
      ) : null}

      {query.trim().length >= 2 ? (
        remote ? (
          <>
            <Text style={t.label}>ОБЛАЧНАЯ БАЗА</Text>
            {remote.filter((p) => !localIds.has(p.id)).length === 0 ? (
              <Text style={t.caption}>
                Новых совпадений нет. Попробуй сканер или создай свой продукт.
              </Text>
            ) : null}
            {remote
              .filter((p) => !localIds.has(p.id))
              .map((p) => (
                <Pressable
                  key={p.id}
                  accessibilityRole="button"
                  accessibilityLabel={p.name}
                  onPress={() => void pickRemote(p)}
                  style={listItemStyle}
                >
                  <Text style={t.body}>{p.name}</Text>
                  <Text style={t.caption}>
                    {[
                      p.brand,
                      `${fmt(p.per100.calories, 0)} ккал / 100 ${p.baseUnit === 'ml' ? 'мл' : 'г'}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </Pressable>
              ))}
          </>
        ) : (
          <Button
            kind="ghost"
            label="Искать в облачной базе"
            loading={remoteBusy}
            onPress={() => void searchCloud()}
          />
        )
      ) : null}
    </Screen>
  );
}
