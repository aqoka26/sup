import { addDays } from '@volt/calculations';
import type { NutrientsFull } from '@volt/types';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { FoodItem } from '../core/nutrition/catalog';
import type { FoodEntryRecord, NutritionTotals } from '../core/nutrition/diary';
import { Row } from './components';
import { ALLERGEN_LABELS, fmt, SOURCE_LABELS, unitLabel } from './labels';
import { colors, radii, spacing, t } from './theme';

export const listItemStyle = StyleSheet.create({
  item: {
    backgroundColor: colors.card,
    borderRadius: radii.md,
    padding: spacing.sm,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    gap: spacing.xxs,
  },
}).item;

const dateFmt = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'short',
  day: 'numeric',
  month: 'long',
});

export function formatLocalDate(localDate: string, today: string): string {
  if (localDate === today) return 'Сегодня';
  if (localDate === addDays(today, -1)) return 'Вчера';
  if (localDate === addDays(today, 1)) return 'Завтра';
  return dateFmt.format(new Date(`${localDate}T12:00:00Z`));
}

export function DateSwitcher({
  date,
  today,
  onChange,
}: {
  date: string;
  today: string;
  onChange: (d: string) => void;
}) {
  const btn = (label: string, a11y: string, to: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      onPress={() => onChange(to)}
      hitSlop={12}
      style={styles.arrow}
    >
      <Text style={t.h3}>{label}</Text>
    </Pressable>
  );
  return (
    <Row style={{ justifyContent: 'space-between', alignItems: 'center' }}>
      {btn('‹', 'Предыдущий день', addDays(date, -1))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Вернуться к сегодняшнему дню"
        onPress={() => onChange(today)}
      >
        <Text style={t.h3}>{formatLocalDate(date, today)}</Text>
      </Pressable>
      {btn('›', 'Следующий день', addDays(date, 1))}
    </Row>
  );
}

export function EntryRow({ entry, onPress }: { entry: FoodEntryRecord; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${entry.name}, ${fmt(entry.calories, 0)} килокалорий. Изменить`}
      onPress={onPress}
      style={styles.entry}
    >
      <View style={{ flex: 1 }}>
        <Text style={t.body} numberOfLines={2}>
          {entry.name}
        </Text>
        <Text style={t.caption}>
          {entry.unit === 'kcal_quick'
            ? 'быстрое добавление'
            : `${fmt(entry.amount, entry.unit === 'serving' ? 1 : 0)} ${unitLabel(entry.unit)}`}
          {' · Б '}
          {fmt(entry.proteinG)} · Ж {fmt(entry.fatG)} · У {fmt(entry.carbsG)}
          {entry.isEstimate ? ' · оценка' : ''}
        </Text>
      </View>
      <Text style={t.bodyStrong}>{fmt(entry.calories, 0)} ккал</Text>
    </Pressable>
  );
}

export function FoodRow({ item, onPress }: { item: FoodItem; onPress: () => void }) {
  const per = item.baseUnit === 'ml' ? '100 мл' : '100 г';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.name}${item.brand ? `, ${item.brand}` : ''}, ${fmt(item.per100.calories, 0)} килокалорий на ${per}`}
      onPress={onPress}
      style={listItemStyle}
    >
      <Row style={{ justifyContent: 'space-between' }}>
        <Text style={[t.body, { flex: 1 }]} numberOfLines={2}>
          {item.name}
        </Text>
        {item.isFavorite ? <Text style={[t.caption, { color: colors.primary }]}>★</Text> : null}
      </Row>
      <Text style={t.caption}>
        {[
          item.brand,
          item.source === 'recipe' ? 'рецепт' : item.source === 'user' ? 'мой продукт' : null,
          `${fmt(item.per100.calories, 0)} ккал / ${per}`,
          `Б ${fmt(item.per100.proteinG)} Ж ${fmt(item.per100.fatG)} У ${fmt(item.per100.carbsG)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
    </Pressable>
  );
}

const EXTRA: readonly { key: keyof NutrientsFull; label: string }[] = [
  { key: 'fiberG', label: 'Клетчатка' },
  { key: 'sugarG', label: 'Сахара' },
  { key: 'saltG', label: 'Соль' },
  { key: 'saturatedFatG', label: 'Насыщенные жиры' },
];

/** Клетчатка, сахар, соль, насыщенные жиры — только известные значения; частичные помечены. */
export function ExtraNutrients({ totals }: { totals: NutritionTotals }) {
  const shown = EXTRA.filter((e) => totals.total[e.key] !== null);
  if (shown.length === 0) return null;
  return (
    <View style={{ gap: spacing.xxs }}>
      {shown.map((e) => (
        <Row key={e.key} style={{ justifyContent: 'space-between' }}>
          <Text style={t.bodySecondary}>{e.label}</Text>
          <Text style={t.body}>
            {totals.partial[e.key] ? '≥ ' : ''}
            {fmt(totals.total[e.key])} г
          </Text>
        </Row>
      ))}
      {shown.some((e) => totals.partial[e.key]) ? (
        <Text style={t.caption}>«≥» — у части продуктов значение неизвестно.</Text>
      ) : null}
    </View>
  );
}

/** Таблица пищевой ценности; неизвестные значения — «—». */
export function NutrientTable({ title, n }: { title: string; n: NutrientsFull }) {
  const rows: [string, number | null, string, number][] = [
    ['Калории', n.calories, 'ккал', 0],
    ['Белки', n.proteinG, 'г', 1],
    ['Жиры', n.fatG, 'г', 1],
    ['  в т. ч. насыщенные', n.saturatedFatG, 'г', 1],
    ['Углеводы', n.carbsG, 'г', 1],
    ['  в т. ч. сахара', n.sugarG, 'г', 1],
    ['Клетчатка', n.fiberG, 'г', 1],
    ['Соль', n.saltG, 'г', 2],
  ];
  return (
    <View style={{ gap: spacing.xxs }} accessible accessibilityLabel={title}>
      <Text style={t.label}>{title.toUpperCase()}</Text>
      {rows.map(([label, v, unit, d]) => (
        <Row key={label} style={{ justifyContent: 'space-between' }}>
          <Text style={label.startsWith(' ') ? t.caption : t.bodySecondary}>{label.trim()}</Text>
          <Text style={t.body}>{v === null ? '—' : `${fmt(v, d)} ${unit}`}</Text>
        </Row>
      ))}
    </View>
  );
}

export function FoodSourceNote({ item }: { item: FoodItem }) {
  return (
    <View style={{ gap: spacing.xxs }}>
      <Text style={t.caption}>Источник: {SOURCE_LABELS[item.source]}</Text>
      {item.allergens.length ? (
        <Text style={t.caption}>
          Аллергены: {item.allergens.map((a) => ALLERGEN_LABELS[a]).join(', ')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  arrow: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    minHeight: 48,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.cardBorder,
  },
});
