import { describe, expect, it } from '@jest/globals';
import { NO_PURPLE, parseColor, srgbToOklch } from '@idx/tokens';
import { APP_ID, PRODUCT_NAME } from '@idx/protocol/config';
import { PALETTES, ROLES } from '../src/theme';
import app from '../app.json';

describe('theme', () => {
  it('maps every role in both themes to a colour React Native can paint', () => {
    for (const t of ['light', 'dark'] as const) for (const r of ROLES) expect(PALETTES[t][r]).toMatch(/^rgba\(\d+, \d+, \d+, [\d.]+\)$/);
    expect(PALETTES.light.background).not.toBe(PALETTES.dark.background);
  });

  it('has no purple anywhere (the tokens rule: hue 270-320 with chroma above the limit)', () => {
    for (const t of ['light', 'dark'] as const) {
      for (const r of ROLES) {
        const { l, c, h } = srgbToOklch(parseColor(PALETTES[t][r].replace(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/, 'rgb($1 $2 $3 / $4)')));
        const purple = h >= NO_PURPLE.from && h <= NO_PURPLE.to && c > NO_PURPLE.maxChroma;
        expect({ t, r, l, purple }).toMatchObject({ purple: false });
      }
    }
  });

  it('the app config uses the product name and bundle id from config.ts', () => {
    expect(app.expo.name).toBe(PRODUCT_NAME);
    expect(app.expo.ios.bundleIdentifier.startsWith(`${APP_ID}.`)).toBe(true);
  });
});
