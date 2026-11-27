import { colors, radii, spacing, typography, type TextStyleToken } from '@volt/design-tokens';
import type { TextStyle } from 'react-native';

export { colors, radii, spacing };

/** Токен типографики → стиль React Native (моноширинные цифры для метрик и таймеров). */
export function text(token: TextStyleToken, color: string = colors.textPrimary): TextStyle {
  return {
    fontFamily: token.fontFamily,
    fontSize: token.fontSize,
    lineHeight: token.lineHeight,
    letterSpacing: token.letterSpacing,
    fontVariant: token.tabularNums ? ['tabular-nums'] : undefined,
    color,
  };
}

export const t = {
  metricXL: text(typography.metricXL),
  metricL: text(typography.metricL),
  h1: text(typography.h1),
  h2: text(typography.h2),
  h3: text(typography.h3),
  body: text(typography.body),
  bodyStrong: text(typography.bodyStrong),
  bodySecondary: text(typography.body, colors.textSecondary),
  caption: text(typography.caption, colors.textSecondary),
  label: text(typography.label, colors.textSecondary),
} as const;
