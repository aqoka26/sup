import { addDays, toLocalDate } from '@volt/calculations';
import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { getActiveGoal, getProfile, listWaterForDay } from '../../src/core/data/queries';
import { getMealTypes } from '../../src/core/nutrition/catalog';
import {
  copyDay,
  groupByMeal,
  listDayEntries,
  saveMealFromEntries,
  totalsOf,
  weekSummary,
} from '../../src/core/nutrition/diary';
import { useAccount, useLiveQuery } from '../../src/state/AppProvider';
import { Button, Card, ErrorText, ProgressBar, Row, Screen } from '../../src/ui/components';
import { fmt, OFF_ATTRIBUTION } from '../../src/ui/labels';
import { CalorieRing, MacroBars } from '../../src/ui/MacroBars';
import { DateSwitcher, EntryRow, ExtraNutrients, formatLocalDate } from '../../src/ui/nutrition';
import { colors, spacing, t } from '../../src/ui/theme';

export default function Nutrition() {
  const account = useAccount();
  const today = toLocalDate(new Date(), account.actions.timeZone);
  const [date, setDate] = useState(today);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data } = useLiveQuery(
    async (db) => {
      const [goal, entries, meals, water, profile, week] = await Promise.all([
        getActiveGoal(db),
        listDayEntries(db, date),
        getMealTypes(db),
        listWaterForDay(db, date),
        getProfile(db),
        weekSummary(db, date),
      ]);
      const offIds = entries.filter((e) => e.productId?.startsWith('off_')).length;
      return { goal, entries, meals, water, profile, week, hasOff: offIds > 0 };
    },
    [date],
  );

  const totals = totalsOf(data?.entries ?? []);
  const eaten = {
    calories: totals.total.calories ?? 0,
    proteinG: totals.total.proteinG ?? 0,
    fatG: totals.total.fatG ?? 0,
    carbsG: totals.total.carbsG ?? 0,
  };
  const groups = groupByMeal(
    data?.entries ?? [],
    (data?.meals ?? []).map((m) => m.id),
  );
  const mealName = new Map(data?.meals.map((m) => [m.id, m.name]) ?? []);
  const water = data?.water.reduce((s, w) => s + w.amountMl, 0) ?? 0;

  const repeatYesterday = async (mealTypeId?: string) => {
    setError(null);
    try {
      const n = await copyDay(account.actions, {
        fromDate: addDays(date, -1),
        toDate: date,
        ...(mealTypeId ? { mealTypeId } : {}),
      });
      setNotice(n ? `Скопировано записей: ${n}` : 'Вчера в этом приёме пищи записей нет');
    } catch {
      setError('Не удалось скопировать записи');
    }
  };

  const saveMeal = async (mealTypeId: string) => {
    const g = groups.find((x) => x.mealTypeId === mealTypeId);
    if (!g?.entries.length) return;
    try {
      await saveMealFromEntries(
        account.actions,
        `${mealName.get(mealTypeId) ?? 'Блюдо'}, ${formatLocalDate(date, today).toLowerCase()}`,
        g.entries,
      );
      setNotice('Сохранено в «Сохранённые блюда»');
    } catch {
      setError('Не удалось сохранить блюдо');
    }
  };

  const add = (mealTypeId: string) =>
    router.push({ pathname: '/food/add', params: { meal: mealTypeId, date } });

  return (
    <Screen>
      <Text style={t.h1}>Питание</Text>
      <DateSwitcher date={date} today={today} onChange={setDate} />
      {data?.goal ? (
        <Card title="Итог дня">
          <CalorieRing eaten={eaten.calories} goal={data.goal.calories} />
          <MacroBars eaten={eaten} goal={data.goal} />
          <ExtraNutrients totals={totals} />
        </Card>
      ) : (
        <Card title="Итог дня">
          <Text style={t.body}>Съедено: {fmt(totals.total.calories, 0)} ккал</Text>
        </Card>
      )}

      <Row style={{ gap: spacing.sm, flexWrap: 'wrap' }}>
        <Button
          compact
          label="Сканер"
          onPress={() =>
            router.push({
              pathname: '/food/scan',
              params: { meal: groups[0]?.mealTypeId ?? 'meal-breakfast', date },
            })
          }
        />
        <Button
          compact
          kind="secondary"
          label="Рецепты"
          onPress={() => router.push({ pathname: '/recipes', params: { date } })}
        />
        <Button
          compact
          kind="secondary"
          label="Меню (ИИ)"
          onPress={() => router.push('/food/meal-plan')}
        />
        <Button
          compact
          kind="secondary"
          label="Холодильник"
          onPress={() => router.push('/food/fridge')}
        />
        <Button
          compact
          kind="secondary"
          label="Быстро ккал"
          onPress={() =>
            router.push({
              pathname: '/food/quick',
              params: { meal: groups[0]?.mealTypeId ?? 'meal-breakfast', date },
            })
          }
        />
        <Button
          compact
          kind="ghost"
          label="Повторить вчера"
          onPress={() => void repeatYesterday()}
        />
      </Row>
      {notice ? (
        <Text style={[t.caption, { color: colors.success }]} accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}
      <ErrorText>{error}</ErrorText>

      {groups.map((g) => (
        <Card
          key={g.mealTypeId}
          title={mealName.get(g.mealTypeId) ?? 'Приём пищи'}
          right={<Text style={t.bodyStrong}>{fmt(g.totals.total.calories, 0)} ккал</Text>}
        >
          {g.entries.map((e) => (
            <EntryRow
              key={e.id}
              entry={e}
              onPress={() => router.push({ pathname: '/food/entry/[id]', params: { id: e.id } })}
            />
          ))}
          {g.entries.length === 0 ? <Text style={t.caption}>Пока ничего не добавлено</Text> : null}
          <Row style={{ gap: spacing.sm, flexWrap: 'wrap' }}>
            <Button compact label="Добавить" onPress={() => add(g.mealTypeId)} />
            <Button
              compact
              kind="ghost"
              label="Как вчера"
              onPress={() => void repeatYesterday(g.mealTypeId)}
            />
            {g.entries.length ? (
              <Button
                compact
                kind="ghost"
                label="Сохранить блюдо"
                onPress={() => void saveMeal(g.mealTypeId)}
              />
            ) : null}
          </Row>
        </Card>
      ))}

      <Card title="Неделя">
        {data?.week.days.map((d) => (
          <View key={d.localDate} style={{ gap: spacing.xxs }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={d.localDate === date ? t.bodyStrong : t.bodySecondary}>
                {formatLocalDate(d.localDate, today)}
              </Text>
              <Text style={t.caption}>
                {d.entries
                  ? `${d.calories} ккал · Б ${fmt(d.proteinG, 0)} Ж ${fmt(d.fatG, 0)} У ${fmt(d.carbsG, 0)}`
                  : 'нет записей'}
              </Text>
            </Row>
            {data.goal ? (
              <ProgressBar
                value={d.calories}
                max={data.goal.calories}
                label={`Калории за ${d.localDate}`}
              />
            ) : null}
          </View>
        ))}
        {data?.week.average ? (
          <Text style={t.caption}>
            В среднем за дни с записями: {data.week.average.calories} ккал, Б{' '}
            {fmt(data.week.average.proteinG, 0)} · Ж {fmt(data.week.average.fatG, 0)} · У{' '}
            {fmt(data.week.average.carbsG, 0)}
          </Text>
        ) : null}
      </Card>

      <Card title="Вода">
        <ProgressBar
          value={water}
          max={data?.goal?.waterMl ?? 0}
          color={colors.info}
          label="Вода за день"
        />
        <Text style={t.caption}>
          {water} из {data?.goal?.waterMl ?? 0} мл
        </Text>
        {date === today ? (
          <Button kind="secondary" label="Добавить воду" onPress={() => router.push('/water')} />
        ) : null}
      </Card>

      {data?.profile?.allergies.length ? (
        <Text style={t.caption}>
          Твои аллергии: {data.profile.allergies.join(', ')} — продукты с ними помечаются.
        </Text>
      ) : null}
      {data?.hasOff ? <Text style={t.caption}>{OFF_ATTRIBUTION}</Text> : null}
      <Button kind="ghost" label="Мои продукты" onPress={() => router.push('/food/my-products')} />
    </Screen>
  );
}
