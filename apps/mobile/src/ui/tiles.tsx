import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radii, spacing, t } from './theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** Показатель с иконкой: значение крупно, подпись мелко. «—» — значение неизвестно. */
export function StatTile({ icon, label, value }: { icon: IconName; label: string; value: string }) {
  return (
    <View
      style={styles.stat}
      accessible
      accessibilityLabel={`${label}: ${value === '—' ? 'нет данных' : value}`}
    >
      <Ionicons name={icon} size={18} color={colors.primary} />
      <Text style={t.bodyStrong} numberOfLines={1}>
        {value}
      </Text>
      <Text style={t.caption} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** Сетка быстрых действий: иконка и короткая подпись, по четыре в ряд. */
export function QuickTiles({
  items,
}: {
  items: { icon: IconName; label: string; onPress: () => void }[];
}) {
  return (
    <View style={styles.grid}>
      {items.map((i) => (
        <Pressable
          key={i.label}
          accessibilityRole="button"
          accessibilityLabel={i.label}
          onPress={i.onPress}
          style={({ pressed }) => [styles.tile, pressed && { opacity: 0.7 }]}
        >
          <View style={styles.iconWrap}>
            <Ionicons name={i.icon} size={22} color={colors.primary} />
          </View>
          <Text style={[t.caption, styles.tileLabel]} numberOfLines={2}>
            {i.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stat: {
    flex: 1,
    gap: 2,
    padding: spacing.sm,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceSecondary,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.sm },
  tile: { width: '25%', alignItems: 'center', gap: spacing.xxs, minHeight: 72 },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.cardBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileLabel: { textAlign: 'center', color: colors.textPrimary },
});
