import { describe, expect, it } from 'vitest';
import { modeFor, themes } from './theme';
import { brandRamp, fontSize, spacing, tokens } from './tokens';

describe('theme', () => {
  it('forced colours win over the colour scheme', () => {
    expect(modeFor(true, true)).toBe('contrast');
    expect(modeFor(true, false)).toBe('contrast');
    expect(modeFor(false, true)).toBe('dark');
    expect(modeFor(false, false)).toBe('light');
  });

  it('builds all three themes from the one accent', () => {
    expect(brandRamp[80]).toBe(tokens.accent);
    expect(Object.keys(themes).sort()).toEqual(['contrast', 'dark', 'light']);
    expect(themes.light.colorBrandBackground).toBe(tokens.accent);
  });

  it('uses the spec scales', () => {
    expect(Object.values(fontSize)).toEqual([12, 14, 20, 28]);
    expect(Object.values(spacing)).toEqual([4, 8, 12, 16, 24, 32]);
    expect(themes.light.fontFamilyBase).toContain('Segoe UI Variable');
    expect(themes.dark.borderRadiusMedium).toBe('4px');
    expect(themes.dark.borderRadiusLarge).toBe('8px');
  });
});
