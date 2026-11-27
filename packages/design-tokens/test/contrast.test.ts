import { describe, expect, it } from 'vitest';
import { colors, contrastRatio, spacing } from '../src';

describe('design tokens', () => {
  it('text colors meet WCAG AA (4.5:1) on background and cards', () => {
    for (const bg of [colors.background, colors.card, colors.surfaceSecondary]) {
      expect(contrastRatio(colors.textPrimary, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.textSecondary, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.primary, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('macro colors are distinguishable on cards (≥ 3:1 for graphics)', () => {
    for (const c of [colors.protein, colors.fats, colors.carbs]) {
      expect(contrastRatio(c, colors.card)).toBeGreaterThanOrEqual(3);
    }
  });
  it('text on the primary button is readable', () => {
    expect(contrastRatio(colors.onPrimary, colors.primary)).toBeGreaterThanOrEqual(7);
  });
  it('spacing follows the 4/8/12/16/24/32 grid', () => {
    expect(Object.values(spacing)).toEqual([4, 8, 12, 16, 24, 32]);
  });
});
