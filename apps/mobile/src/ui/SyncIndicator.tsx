import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useApp } from '../state/AppProvider';
import { colors, radii, spacing, t } from './theme';

/** Состояние синхронизации: цвет всегда продублирован текстом. */
export function SyncIndicator() {
  const { syncStatus, syncing, syncNow } = useApp();
  let color: string = colors.success;
  let label = 'Синхронизировано';
  if (syncing) {
    color = colors.info;
    label = 'Синхронизация…';
  } else if (syncStatus?.conflicts) {
    color = colors.warning;
    label = `Конфликты: ${syncStatus.conflicts}`;
  } else if (syncStatus?.failed) {
    color = colors.error;
    label = `Ошибки: ${syncStatus.failed}`;
  } else if (syncStatus?.pending) {
    color = syncStatus.lastError ? colors.warning : colors.info;
    label = syncStatus.lastError
      ? `Офлайн · ждут ${syncStatus.pending}`
      : `Ждут отправки: ${syncStatus.pending}`;
  } else if (syncStatus?.lastError) {
    color = colors.warning;
    label = 'Нет связи с сервером';
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. Нажми, чтобы синхронизировать`}
      onPress={() => void syncNow()}
      hitSlop={8}
      style={styles.pill}
    >
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={t.caption}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xxs,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceSecondary,
    alignSelf: 'flex-start',
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
