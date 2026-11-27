import { Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import type { DayNutritionTotals } from '../core/data/queries';
import { ProgressBar, Row } from './components';
import { colors, spacing, t } from './theme';

const MACROS = [
  { key: 'proteinG', label: 'Белки', color: colors.protein },
  { key: 'fatG', label: 'Жиры', color: colors.fats },
  { key: 'carbsG', label: 'Углеводы', color: colors.carbs },
] as const;

export function MacroBars({
  eaten,
  goal,
}: {
  eaten: DayNutritionTotals;
  goal: { proteinG: number; fatG: number; carbsG: number };
}) {
  return (
    <View style={{ gap: spacing.sm }}>
      {MACROS.map((m) => {
        const value = Math.round(eaten[m.key]);
        const target = goal[m.key];
        const left = target - value;
        return (
          <View key={m.key} style={{ gap: spacing.xxs }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={t.body}>{m.label}</Text>
              <Text style={t.caption}>
                {value} / {target} г · {left >= 0 ? `осталось ${left}` : `сверх цели ${-left}`}
              </Text>
            </Row>
            <ProgressBar
              value={value}
              max={target}
              color={m.color}
              label={`${m.label}: ${value} из ${target} грамм`}
            />
          </View>
        );
      })}
    </View>
  );
}

/** Кольцо калорий: цель, съедено, остаток, процент. При превышении — факт без оценок. */
export function CalorieRing({ eaten, goal }: { eaten: number; goal: number }) {
  const value = Math.round(eaten);
  const left = goal - value;
  const percent = goal > 0 ? Math.round((value / goal) * 100) : 0;
  const size = 168;
  const stroke = 14;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const ratio = goal > 0 ? Math.min(1, value / goal) : 0;
  return (
    <Row style={{ gap: spacing.md }}>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={`Калории: съедено ${value} из ${goal}, ${percent} процентов`}
        style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
      >
        <Svg width={size} height={size} style={{ position: 'absolute' }}>
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={colors.surfaceSecondary}
            strokeWidth={stroke}
            fill="none"
          />
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={colors.primary}
            strokeWidth={stroke}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={circumference * (1 - ratio)}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        </Svg>
        <Text style={t.metricL}>{left >= 0 ? left : value}</Text>
        <Text style={t.caption}>{left >= 0 ? 'осталось' : 'съедено'}</Text>
      </View>
      <View style={{ flex: 1, gap: spacing.xxs }}>
        <Text style={t.caption}>Цель</Text>
        <Text style={t.bodyStrong}>{goal} ккал</Text>
        <Text style={t.caption}>Съедено</Text>
        <Text style={t.bodyStrong}>{value} ккал</Text>
        <Text style={t.caption}>Выполнено</Text>
        <Text style={t.bodyStrong}>{percent}%</Text>
      </View>
    </Row>
  );
}
