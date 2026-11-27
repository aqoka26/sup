/**
 * @volt/design-tokens — дизайн-система HYBRID: Carbon Black + Volt Lime.
 * Единый источник цветов, отступов, радиусов и типографики для мобильного
 * приложения, административной панели и сайта.
 */

export const colors = {
  background: '#0D0F12',
  card: '#171B21',
  surfaceSecondary: '#1D222B',
  cardBorder: '#242A34',
  divider: '#2B313D',

  primary: '#CCFF00',
  onPrimary: '#0D0F12',
  textPrimary: '#FFFFFF',
  textSecondary: '#8E96A4',
  disabled: '#5E6572',

  protein: '#00E5FF',
  fats: '#FF9F1C',
  carbs: '#FF3B5C',

  success: '#32D74B',
  warning: '#FFD60A',
  error: '#FF453A',
  info: '#64D2FF',
} as const;

export type ColorToken = keyof typeof colors;

/** Шкала нагрузки карты мышц. Цвет всегда дублируется текстовой подписью уровня. */
export const muscleLoadScale = {
  none: { color: '#3A404B', labelKey: 'muscle_load.none' },
  moderate: { color: colors.primary, labelKey: 'muscle_load.moderate' },
  high: { color: '#FFB020', labelKey: 'muscle_load.high' },
  veryHigh: { color: colors.error, labelKey: 'muscle_load.very_high' },
} as const;

/** Сетка отступов 4/8/12/16/24/32. */
export const spacing = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 24,
  xl: 32,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  card: 16,
  cardLarge: 20,
  pill: 999,
} as const;

/** Минимальный размер интерактивной области, dp. */
export const minTouchTarget = 48;

export const borderWidth = {
  hairline: 1,
} as const;

export const fontFamilies = {
  /** Manrope — заголовки и спортивные показатели (SIL OFL 1.1, поддерживает кириллицу). */
  display: 'Manrope',
  displayBold: 'Manrope-Bold',
  displayExtraBold: 'Manrope-ExtraBold',
  /** Inter — интерфейс и длинные тексты (SIL OFL 1.1, поддерживает кириллицу). */
  body: 'Inter',
  bodyMedium: 'Inter-Medium',
  bodySemiBold: 'Inter-SemiBold',
} as const;

export interface TextStyleToken {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  letterSpacing?: number;
  /** Моноширинные цифры для таймеров, калорий, весов. */
  tabularNums?: boolean;
}

export const typography = {
  metricXL: {
    fontFamily: fontFamilies.displayExtraBold,
    fontSize: 48,
    lineHeight: 52,
    letterSpacing: -1,
    tabularNums: true,
  },
  metricL: {
    fontFamily: fontFamilies.displayBold,
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.5,
    tabularNums: true,
  },
  h1: {
    fontFamily: fontFamilies.displayExtraBold,
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.5,
  },
  h2: { fontFamily: fontFamilies.displayBold, fontSize: 22, lineHeight: 28 },
  h3: { fontFamily: fontFamilies.displayBold, fontSize: 18, lineHeight: 24 },
  body: { fontFamily: fontFamilies.body, fontSize: 16, lineHeight: 22 },
  bodyStrong: { fontFamily: fontFamilies.bodySemiBold, fontSize: 16, lineHeight: 22 },
  caption: { fontFamily: fontFamilies.bodyMedium, fontSize: 13, lineHeight: 18 },
  label: {
    fontFamily: fontFamilies.bodySemiBold,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.4,
  },
  timer: { fontFamily: fontFamilies.displayBold, fontSize: 56, lineHeight: 60, tabularNums: true },
} as const satisfies Record<string, TextStyleToken>;

export const motion = {
  durationFast: 150,
  durationBase: 250,
  durationSlow: 450,
  /** Кольца прогресса и БЖУ-бары. */
  progressDuration: 700,
  /** При включённом «Уменьшить движение» анимации заменяются мгновенной сменой состояния. */
  reducedMotionDuration: 0,
} as const;

export const theme = {
  colors,
  spacing,
  radii,
  typography,
  motion,
  minTouchTarget,
  borderWidth,
  fontFamilies,
} as const;
export type Theme = typeof theme;

// ───────────── Контраст (WCAG 2.x) ─────────────

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new RangeError(`Invalid hex color: ${hex}`);
  const n = parseInt(m[1]!, 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
