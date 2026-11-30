import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { parseMarkdown, type Span } from '../core/ai/markdown';
import { colors, radii, spacing, t } from './theme';

function Spans({ spans }: { spans: Span[] }) {
  return (
    <>
      {spans.map((s, i) => (
        <Text
          key={i}
          style={[
            s.bold && { fontFamily: t.bodyStrong.fontFamily },
            s.italic && { fontStyle: 'italic' },
            s.code && styles.code,
          ]}
        >
          {s.text}
        </Text>
      ))}
    </>
  );
}

/** Отображение ответа тренера. Текст выделяемый — его можно скопировать частично. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  return (
    <View style={{ gap: spacing.xs }}>
      {blocks.map((b, i) => {
        if (b.kind === 'rule') return <View key={i} style={styles.rule} />;
        if (b.kind === 'heading')
          return (
            <Text key={i} selectable style={b.level === 1 ? t.h2 : t.h3} accessibilityRole="header">
              <Spans spans={b.spans} />
            </Text>
          );
        if (b.kind === 'bullet')
          return (
            <View key={i} style={[styles.bullet, { paddingLeft: b.depth * spacing.md }]}>
              <Text style={[t.body, styles.marker]}>{b.marker}</Text>
              <Text selectable style={[t.body, { flex: 1 }]}>
                <Spans spans={b.spans} />
              </Text>
            </View>
          );
        return (
          <Text key={i} selectable style={t.body}>
            <Spans spans={b.spans} />
          </Text>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  code: {
    fontFamily: 'monospace',
    backgroundColor: colors.surfaceSecondary,
    color: colors.primary,
    borderRadius: radii.sm,
  },
  rule: { height: 1, backgroundColor: colors.divider, marginVertical: spacing.xs },
  bullet: { flexDirection: 'row', gap: spacing.xs },
  marker: { color: colors.primary, minWidth: 14 },
});
