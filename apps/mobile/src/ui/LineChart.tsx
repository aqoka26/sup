import type { DatedValue } from '@volt/calculations';
import { useState } from 'react';
import {
  Pressable,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';
import { colors, radii, spacing, t } from './theme';

const dayIndex = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

const shortDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const fmtDate = (d: string) => shortDate.format(new Date(`${d}T12:00:00Z`));

/**
 * Линейный график по датам. Ось X — календарные дни (пропуски видны как промежутки по
 * времени, а не как нули). Точки интерактивны: нажатие показывает дату и значение.
 * Для экранного диктора — текстовая сводка и список точек.
 */
export function LineChart({
  points,
  trend,
  unit,
  digits = 1,
  color = colors.primary,
  height = 200,
  label,
}: {
  points: readonly DatedValue[];
  trend?: readonly DatedValue[] | null;
  unit: string;
  digits?: number;
  color?: string;
  height?: number;
  label: string;
}) {
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const fmtV = (v: number) =>
    `${v.toLocaleString('ru-RU', { maximumFractionDigits: digits })} ${unit}`;

  if (points.length === 0) {
    return (
      <View style={{ height: 120, justifyContent: 'center', alignItems: 'center' }}>
        <Text style={t.bodySecondary}>Нет данных за этот период</Text>
      </View>
    );
  }

  const pad = { left: 44, right: 12, top: 16, bottom: 24 };
  const all = [...points, ...(trend ?? [])];
  let min = Math.min(...all.map((p) => p.value));
  let max = Math.max(...all.map((p) => p.value));
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  min -= span * 0.08;
  max += span * 0.08;
  const x0 = dayIndex(points[0]!.date);
  const x1 = Math.max(x0 + 1, dayIndex(points[points.length - 1]!.date));
  const innerW = Math.max(1, width - pad.left - pad.right);
  const innerH = height - pad.top - pad.bottom;
  const px = (d: string) => pad.left + ((dayIndex(d) - x0) / (x1 - x0)) * innerW;
  const py = (v: number) => pad.top + (1 - (v - min) / (max - min)) * innerH;
  const path = (pts: readonly DatedValue[]) =>
    pts
      .map((p, i) => `${i ? 'L' : 'M'}${px(p.date).toFixed(1)},${py(p.value).toFixed(1)}`)
      .join(' ');
  const ticks = [max - (max - min) * 0.08, (max + min) / 2, min + (max - min) * 0.08];

  const onPress = (e: GestureResponderEvent) => {
    const x = e.nativeEvent.locationX;
    let best = 0;
    let bestD = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(px(p.date) - x);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    setSelected(best);
  };

  const sel = selected !== null ? points[selected] : null;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  return (
    <View style={{ gap: spacing.xs }}>
      <View style={{ minHeight: 40 }}>
        {sel ? (
          <View
            style={{
              backgroundColor: colors.surfaceSecondary,
              borderRadius: radii.sm,
              padding: spacing.xs,
            }}
          >
            <Text style={t.bodyStrong}>{fmtV(sel.value)}</Text>
            <Text style={t.caption}>
              {fmtDate(sel.date)}
              {trend
                ? (() => {
                    const tr = trend.find((p) => p.date === sel.date);
                    return tr ? ` · среднее за 7 дней ${fmtV(tr.value)}` : '';
                  })()
                : ''}
            </Text>
          </View>
        ) : (
          <Text style={t.caption}>Нажми на график, чтобы увидеть значение точки</Text>
        )}
      </View>
      <Pressable
        onPress={onPress}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`${label}: ${points.length} точек, с ${fmtDate(first.date)} ${fmtV(first.value)} до ${fmtDate(last.date)} ${fmtV(last.value)}`}
        style={{ height }}
      >
        {width > 0 ? (
          <Svg width={width} height={height}>
            {ticks.map((v) => (
              <Line
                key={v}
                x1={pad.left}
                x2={width - pad.right}
                y1={py(v)}
                y2={py(v)}
                stroke={colors.divider}
                strokeWidth={1}
              />
            ))}
            {ticks.map((v) => (
              <SvgText
                key={`l${v}`}
                x={pad.left - 6}
                y={py(v) + 4}
                fill={colors.textSecondary}
                fontSize={11}
                textAnchor="end"
              >
                {v.toLocaleString('ru-RU', { maximumFractionDigits: span < 5 ? 1 : 0 })}
              </SvgText>
            ))}
            <SvgText x={pad.left} y={height - 6} fill={colors.textSecondary} fontSize={11}>
              {fmtDate(first.date)}
            </SvgText>
            <SvgText
              x={width - pad.right}
              y={height - 6}
              fill={colors.textSecondary}
              fontSize={11}
              textAnchor="end"
            >
              {fmtDate(last.date)}
            </SvgText>
            {trend && trend.length > 1 ? (
              <Path
                d={path(trend)}
                stroke={colors.info}
                strokeWidth={2}
                fill="none"
                strokeDasharray="6 4"
              />
            ) : null}
            {points.length > 1 ? (
              <Path d={path(points)} stroke={color} strokeWidth={2.5} fill="none" />
            ) : null}
            {points.map((p, i) => (
              <Circle
                key={p.date}
                cx={px(p.date)}
                cy={py(p.value)}
                r={selected === i ? 6 : points.length > 60 ? 2 : 3.5}
                fill={selected === i ? colors.textPrimary : color}
              />
            ))}
          </Svg>
        ) : null}
      </Pressable>
      {trend ? (
        <Text style={t.caption}>
          Сплошная линия — замеры, пунктир — скользящее среднее за 7 дней.
        </Text>
      ) : null}
    </View>
  );
}
