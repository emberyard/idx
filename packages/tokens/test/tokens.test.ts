import { describe, expect, it } from 'vitest';
import { inGamut, oklchToSrgb, toHex } from '../src/color.ts';
import { ACCENT, COLOR_ROLES, colors, radius, size, text, windowBackground } from '../src/tokens.ts';

describe('colour conversion', () => {
  it('reproduces the reference primary hex (validates the math)', () => {
    expect(toHex(oklchToSrgb(0.488, 0.217, 264))).toBe('#1b4ed8');
    expect(toHex(oklchToSrgb(0.571, 0.21, 264))).toBe('#346bf1');
  });
});

describe('accent', () => {
  it('is indigo at the reference lightness/chroma', () => {
    expect(ACCENT.hue).toBe(277);
    expect(colors.light.primary).toBe('oklch(0.488 0.217 277)');
    expect(colors.dark.primary).toBe('oklch(0.571 0.21 277)');
  });
  it('is inside sRGB and matches the documented hex', () => {
    const l = oklchToSrgb(ACCENT.light.l, ACCENT.light.c, ACCENT.hue);
    const d = oklchToSrgb(ACCENT.dark.l, ACCENT.dark.c, ACCENT.hue);
    expect(inGamut(l)).toBe(true);
    expect(inGamut(d)).toBe(true);
    expect(toHex(l)).toBe(ACCENT.light.hex);
    expect(toHex(d)).toBe(ACCENT.dark.hex);
  });
  it('never uses the reference brand hue', () => {
    expect(JSON.stringify(colors)).not.toMatch(/ 264\)/);
  });
});

describe('themes', () => {
  it('defines every role in both themes', () => {
    for (const role of COLOR_ROLES) {
      expect(colors.light[role], `light.${role}`).toBeTruthy();
      expect(colors.dark[role], `dark.${role}`).toBeTruthy();
    }
  });
  it('dark is #0a0a0a with white-alpha layers and a pure-black sidebar', () => {
    expect(colors.dark.background).toBe('#0a0a0a');
    expect(colors.dark.sidebar).toBe('#000000');
    expect(colors.dark.border).toBe('rgba(255,255,255,0.06)');
    expect(colors.dark.hover).toMatch(/^rgba\(255,255,255,/);
  });
  it('light is neutral zinc', () => {
    expect(colors.light.background).toBe('#fcfcfc');
    expect(colors.light.foreground).toBe('#27272a');
  });
  it('code wells are dark in both themes', () => {
    for (const t of ['light', 'dark'] as const) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(colors[t].well.slice(i, i + 2), 16));
      expect((r! + g! + b!) / 3).toBeLessThan(40);
    }
  });
});

describe('scales', () => {
  it('has the chrome type, control height and radius from spec §10', () => {
    expect(text.sm).toEqual(['14px', '20px']);
    expect(text.xs).toEqual(['12px', '16px']);
    expect(size.control).toBe('32px');
    expect(radius.control).toBe('8px');
    expect(size.topbar).toBe('52px');
    expect(size.sidebar).toBe('256px');
    expect(radius['3xl']).toBe('22px');
    expect(radius['2xl']).toBe('18px');
  });
});

describe('desktop contract', () => {
  it('exports windowBackground matching the page background (no flash on window open)', () => {
    expect(windowBackground).toEqual({ dark: colors.dark.background, light: colors.light.background });
  });
});
