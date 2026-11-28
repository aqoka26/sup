import { useRef, useState } from 'react';
import { PanResponder, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { colors, radii } from './theme';

/**
 * Слайдер количества (граммовки). Значение округляется до шага; для доступности
 * поддерживает действия increment/decrement экранного диктора.
 */
export function AmountSlider({
  value,
  max,
  step,
  onChange,
  label,
}: {
  value: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  label: string;
}) {
  const [width, setWidth] = useState(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const widthRef = useRef(0);
  // Обработчики жестов создаются один раз, поэтому актуальные max/step берутся из ref.
  const cfg = useRef({ max, step });
  cfg.current = { max, step };
  const clamp = (v: number) => {
    const { max: m, step: s } = cfg.current;
    return Math.min(m, Math.max(s, Math.round(v / s) * s));
  };
  const fromX = (x: number) => clamp((x / Math.max(1, widthRef.current)) * cfg.current.max);
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => onChangeRef.current(fromX(e.nativeEvent.locationX)),
      onPanResponderMove: (e) => onChangeRef.current(fromX(e.nativeEvent.locationX)),
    }),
  ).current;

  const ratio = Math.min(1, Math.max(0, value / max));
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min: step, max, now: Math.round(value) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) =>
        onChange(clamp(value + (e.nativeEvent.actionName === 'increment' ? step : -step)))
      }
      onLayout={(e: LayoutChangeEvent) => {
        widthRef.current = e.nativeEvent.layout.width;
        setWidth(e.nativeEvent.layout.width);
      }}
      style={styles.hit}
      {...responder.panHandlers}
    >
      <View style={styles.track} pointerEvents="none">
        <View style={[styles.fill, { width: `${ratio * 100}%` }]} />
      </View>
      <View
        pointerEvents="none"
        style={[styles.thumb, { left: Math.max(0, ratio * width - THUMB / 2) }]}
      />
    </View>
  );
}

const THUMB = 28;
const styles = StyleSheet.create({
  hit: { height: 48, justifyContent: 'center' },
  track: {
    height: 6,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSecondary,
    overflow: 'hidden',
  },
  fill: { height: 6, backgroundColor: colors.primary },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: colors.primary,
    top: (48 - THUMB) / 2,
  },
});
