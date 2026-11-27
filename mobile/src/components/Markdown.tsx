import React from 'react';
import { Text, View } from 'react-native';
import { colors, font } from '@/theme';

/**
 * Lightweight Markdown renderer for chat bubbles: headings, **bold**, *italic*,
 * `code`, bullet and numbered lists. Enough for coach answers and works while streaming.
 */
function inline(text: string, keyPrefix: string, baseColor: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|\*[^*\s][^*]*\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const k = `${keyPrefix}-${i++}`;
    if (tok.startsWith('**') || tok.startsWith('__')) {
      out.push(
        <Text key={k} style={{ fontWeight: '800', color: baseColor === colors.text ? colors.accent : baseColor }}>
          {tok.slice(2, -2)}
        </Text>,
      );
    } else if (tok.startsWith('`')) {
      out.push(
        <Text key={k} style={{ fontFamily: 'monospace', backgroundColor: colors.elevated }}>
          {tok.slice(1, -1)}
        </Text>,
      );
    } else {
      out.push(
        <Text key={k} style={{ fontStyle: 'italic' }}>
          {tok.slice(1, -1)}
        </Text>,
      );
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text, color = colors.text }: { text: string; color?: string }) {
  const lines = text.replace(/\r/g, '').split('\n');
  return (
    <View style={{ gap: 4 }}>
      {lines.map((raw, idx) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <View key={idx} style={{ height: 4 }} />;
        const heading = line.match(/^#{1,4}\s+(.*)$/);
        if (heading) {
          return (
            <Text key={idx} style={[font.h3, { color, marginTop: 4 }]}>
              {inline(heading[1], `h${idx}`, color)}
            </Text>
          );
        }
        const bullet = line.match(/^(\s*)[-*•]\s+(.*)$/);
        const numbered = line.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
        if (bullet || numbered) {
          const indent = ((bullet ?? numbered)![1].length / 2) * 12;
          const marker = bullet ? '•' : `${numbered![2]}.`;
          const content = bullet ? bullet[2] : numbered![3];
          return (
            <View key={idx} style={{ flexDirection: 'row', paddingLeft: indent, gap: 8 }}>
              <Text style={[font.body, { color: colors.accent, fontWeight: '800' }]}>{marker}</Text>
              <Text style={[font.body, { color, flex: 1 }]}>{inline(content, `l${idx}`, color)}</Text>
            </View>
          );
        }
        return (
          <Text key={idx} style={[font.body, { color }]}>
            {inline(line, `p${idx}`, color)}
          </Text>
        );
      })}
    </View>
  );
}
