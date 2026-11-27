import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop, Text as SvgText } from 'react-native-svg';
import { colors, font } from '@/theme';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** Daily calorie ring: eaten / remaining / goal, tap toggles the centre label. */
export function CalorieRing({ eaten, goal, size = 200 }: { eaten: number; goal: number; size?: number }) {
  const stroke = 16;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = goal > 0 ? Math.min(eaten / goal, 1) : 0;
  const over = eaten > goal;
  const anim = useRef(new Animated.Value(0)).current;
  const [mode, setMode] = useState<'left' | 'eaten'>('left');

  useEffect(() => {
    Animated.timing(anim, { toValue: pct, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [pct, anim]);

  const dashOffset = anim.interpolate({ inputRange: [0, 1], outputRange: [c, 0] });
  const left = Math.round(goal - eaten);

  return (
    <Pressable onPress={() => setMode((m) => (m === 'left' ? 'eaten' : 'left'))} style={{ width: size, height: size }}>
      <Svg width={size} height={size}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.track} strokeWidth={stroke} fill="none" />
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={over ? colors.danger : colors.accent}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={`${c} ${c}`}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={font.overline}>{mode === 'left' ? (over ? 'Перебор' : 'Осталось') : 'Съедено'}</Text>
        <Text style={[font.hero, over && mode === 'left' && { color: colors.danger }]}>
          {mode === 'left' ? Math.abs(left) : Math.round(eaten)}
        </Text>
        <Text style={font.caption}>из {goal} ккал</Text>
      </View>
    </Pressable>
  );
}

export function MacroBar({ label, value, goal, color }: { label: string; value: number; goal: number; color: string }) {
  const pct = goal > 0 ? Math.min(value / goal, 1) : 0;
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(anim, { toValue: pct, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [pct, anim]);
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={[font.caption, { color: colors.text, fontWeight: '700' }]}>{label}</Text>
        <Text style={font.caption}>
          <Text style={{ color, fontWeight: '800' }}>{Math.round(value)}</Text> / {goal} г
        </Text>
      </View>
      <View style={{ height: 8, backgroundColor: colors.track, borderRadius: 4, overflow: 'hidden' }}>
        <Animated.View
          style={{
            height: 8,
            borderRadius: 4,
            backgroundColor: value > goal * 1.05 ? colors.danger : color,
            width: anim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
          }}
        />
      </View>
    </View>
  );
}

export interface Point {
  label: string; // date label
  value: number;
}

/** Interactive line chart: drag/tap to inspect a point. */
export function LineChart({ data, color = colors.accent, unit = '', height = 180 }: { data: Point[]; color?: string; unit?: string; height?: number }) {
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const pad = { top: 20, bottom: 24, left: 8, right: 8 };

  if (data.length === 0) {
    return (
      <View style={{ height, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={font.caption}>Нет данных за период</Text>
      </View>
    );
  }

  const values = data.map((d) => d.value);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const innerW = Math.max(width - pad.left - pad.right, 1);
  const innerH = height - pad.top - pad.bottom;
  const x = (i: number) => pad.left + (data.length === 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const y = (v: number) => pad.top + innerH - ((v - min) / (max - min)) * innerH;

  const path = data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(d.value).toFixed(1)}`).join(' ');
  const area = `${path} L ${x(data.length - 1)} ${pad.top + innerH} L ${x(0)} ${pad.top + innerH} Z`;
  const sel = active ?? data.length - 1;

  const pick = (px: number) => {
    if (data.length === 1) return setActive(0);
    const i = Math.round(((px - pad.left) / innerW) * (data.length - 1));
    setActive(Math.max(0, Math.min(data.length - 1, i)));
  };

  return (
    <View
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={(e) => pick(e.nativeEvent.locationX)}
      onResponderMove={(e) => pick(e.nativeEvent.locationX)}
      style={{ height }}
    >
      {width > 0 && (
        <Svg width={width} height={height}>
          <Defs>
            <LinearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={color} stopOpacity={0.28} />
              <Stop offset="1" stopColor={color} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Path d={area} fill="url(#fill)" />
          <Path d={path} stroke={color} strokeWidth={2.5} fill="none" strokeLinejoin="round" strokeLinecap="round" />
          <Line x1={x(sel)} x2={x(sel)} y1={pad.top} y2={pad.top + innerH} stroke={colors.cardBorder} strokeDasharray="4 4" />
          <Circle cx={x(sel)} cy={y(data[sel].value)} r={6} fill={colors.bg} stroke={color} strokeWidth={3} />
          <SvgText x={pad.left} y={height - 6} fill={colors.textSecondary} fontSize={11}>
            {data[0].label}
          </SvgText>
          <SvgText x={width - pad.right} y={height - 6} fill={colors.textSecondary} fontSize={11} textAnchor="end">
            {data[data.length - 1].label}
          </SvgText>
        </Svg>
      )}
      <View style={{ position: 'absolute', top: 0, right: 0, alignItems: 'flex-end' }}>
        <Text style={[font.h3, { color }]}>
          {data[sel].value}
          {unit ? ` ${unit}` : ''}
        </Text>
        <Text style={font.caption}>{data[sel].label}</Text>
      </View>
    </View>
  );
}
