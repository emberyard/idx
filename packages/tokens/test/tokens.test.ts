import { describe, expect, it } from 'vitest';
import { contrast, inGamut, oklchToSrgb, parseColor, toHex } from '../src/color.ts';
import { ACCENT, COLOR_ROLES, colors, radius, size, text, windowBackground } from '../src/tokens.ts';

describe('colour conversion', () => {
  it('reproduces the reference primary hex (validates the math)', () => {
    expect(toHex(oklchToSrgb(0.488, 0.217, 264))).toBe('#1b4ed8');
    expect(toHex(oklchToSrgb(0.571, 0.21, 264))).toBe('#346bf1');
  });
});

describe('accent', () => {
  it('is indigo, toned down (chroma 0.16 dark / 0.17 light)', () => {
    expect(ACCENT.hue).toBe(277);
    expect(colors.light.primary).toBe(`oklch(${ACCENT.light.l} ${ACCENT.light.c} 277)`);
    expect(colors.dark.primary).toBe(`oklch(${ACCENT.dark.l} ${ACCENT.dark.c} 277)`);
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
  it('defines every role in both themes, and nothing else', () => {
    for (const t of ['light', 'dark'] as const) {
      expect(Object.keys(colors[t]).sort(), t).toEqual([...COLOR_ROLES].sort());
      for (const role of COLOR_ROLES) expect(colors[t][role], `${t}.${role}`).toBeTruthy();
    }
  });
  it('dark is warm charcoal, stepped: well < sidebar < background < card < popover < message', () => {
    const L = (role: keyof typeof colors.dark) => Number(/^oklch\(([\d.]+)/.exec(colors.dark[role])![1]);
    const ladder = (['well', 'sidebar', 'background', 'card', 'popover', 'message'] as const).map(L);
    expect(ladder).toEqual([...ladder].sort((a, b) => a - b));
    expect(colors.dark.background).toMatch(/ 85\)$/);
  });
  it('light is ivory (warm hue 85), not neutral zinc', () => {
    expect(colors.light.background).toMatch(/^oklch\(0\.9\d+ 0\.00\d+ 85\)$/);
  });
  it('code wells are dark in both themes', () => {
    for (const t of ['light', 'dark'] as const) {
      expect(contrast(parseColor(colors[t].well), parseColor('#000000')), t).toBeLessThan(1.6);
    }
  });
  it('has no gold anywhere (hues 80–100 only for near-neutrals)', () => {
    for (const t of ['light', 'dark'] as const) {
      for (const [role, v] of Object.entries(colors[t])) {
        const m = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)/.exec(v);
        if (m && Number(m[3]) >= 80 && Number(m[3]) <= 100) expect(Number(m[2]), `${t}.${role} ${v}`).toBeLessThan(0.03);
      }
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
    for (const t of ['light', 'dark'] as const) {
      expect(windowBackground[t], t).toMatch(/^#[0-9a-f]{6}$/);
      expect(windowBackground[t]).toBe(toHex(Object.values(parseColor(colors[t].background)).slice(0, 3)));
    }
  });
});
