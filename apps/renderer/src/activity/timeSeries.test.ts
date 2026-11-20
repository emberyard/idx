import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { colorsV2, contrast, lookBase, lookPalette, resolveToken, type LookTheme } from '@idx/tokens';
import { describe, expect, it } from 'vitest';
import { TIME_SERIES, gapClass } from './timeSeries';

const hueOf = (theme: LookTheme, role: (typeof TIME_SERIES)[keyof typeof TIME_SERIES]): number => {
  const raw = colorsV2[theme][role];
  const m = /oklch\([\d.]+ [\d.]+ ([\d.]+)/.exec(raw);
  if (!m) throw new Error(raw);
  return Number(m[1]);
};

describe('time chart series colours', () => {
  const roles = Object.values(TIME_SERIES);
  it('are four hues, each at least 3:1 on the card in dark and light', () => {
    expect(new Set(roles).size).toBe(4);
    for (const theme of ['dark', 'light'] as LookTheme[]) {
      const palette = lookPalette(theme);
      const base = lookBase[theme];
      const card = resolveToken(base, 'card', palette);
      const hues = roles.map((role) => hueOf(theme, role)).sort((a, b) => a - b);
      for (let i = 0; i < hues.length; i++) {
        const gap = i === hues.length - 1 ? hues[0]! + 360 - hues[i]! : hues[i + 1]! - hues[i]!;
        expect(gap).toBeGreaterThanOrEqual(40);
      }
      for (const role of roles) {
        expect(contrast(resolveToken(base, role, palette), card)).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

describe('series colours are chart tokens, and "before recording" is not a series', () => {
  it('no series reuses a project colour', () => {
    for (const role of Object.values(TIME_SERIES)) expect(role.startsWith('chart-')).toBe(true);
  });
  it('before recording began is a neutral hatch; every other stretch uses the gap series colour', () => {
    expect(gapClass('before')).toBe('hatch-unmeasured');
    expect(gapClass('closed')).toBe('bg-chart-4');
    expect(gapClass('idle')).not.toBe(gapClass('before'));
  });
});

describe('the "before recording began" hatch is readable (3:1 non-text contrast, in both themes)', () => {
  it('the stripe colour holds 3:1 on the chart well and on the card', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
    const rule = /@utility hatch-unmeasured \{[\s\S]*?\n\}/.exec(css)?.[0] ?? '';
    const token = /repeating-linear-gradient\(135deg, var\(--idx-([a-z-]+)\)/.exec(rule)?.[1];
    expect(token).toBeDefined();
    for (const theme of ['dark', 'light'] as LookTheme[]) {
      const palette = lookPalette(theme);
      const base = lookBase[theme];
      const stripe = resolveToken(base, token as 'field-border', palette);
      for (const ground of ['well', 'card'] as const) expect(contrast(stripe, resolveToken(base, ground, palette))).toBeGreaterThanOrEqual(3);
    }
  });
});
