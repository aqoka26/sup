export const colors = {
  bg: '#0D0F12',
  card: '#171B21',
  cardBorder: '#242A34',
  elevated: '#1E232B',
  accent: '#CCFF00',
  accentText: '#0D0F12',
  protein: '#00E5FF',
  fats: '#FF9F1C',
  carbs: '#FF3B5C',
  danger: '#FF453A',
  water: '#3D9BFF',
  text: '#FFFFFF',
  textSecondary: '#8E96A4',
  track: '#242A34',
} as const;

export const radius = { card: 16, chip: 999, button: 14, input: 12 } as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const font = {
  /** Display numbers: calories, weights, timers. */
  hero: { fontSize: 44, fontWeight: '900' as const, letterSpacing: -1.5, color: colors.text },
  number: { fontSize: 28, fontWeight: '800' as const, letterSpacing: -0.8, color: colors.text },
  h1: { fontSize: 28, fontWeight: '800' as const, letterSpacing: -0.5, color: colors.text },
  h2: { fontSize: 20, fontWeight: '700' as const, color: colors.text },
  h3: { fontSize: 16, fontWeight: '700' as const, color: colors.text },
  body: { fontSize: 15, fontWeight: '400' as const, color: colors.text, lineHeight: 21 },
  caption: { fontSize: 13, fontWeight: '500' as const, color: colors.textSecondary },
  overline: {
    fontSize: 11,
    fontWeight: '700' as const,
    color: colors.textSecondary,
    letterSpacing: 1.2,
    textTransform: 'uppercase' as const,
  },
} as const;
