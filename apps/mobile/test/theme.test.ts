import { describe, expect, it } from '@jest/globals';
import { NO_PURPLE, contrast, parseColor, srgbToOklch } from '@idx/tokens';
import { APP_ID, PRODUCT_NAME } from '@idx/protocol/config';
import { PALETTES, ROLES, type Palette } from '../src/theme';
import { splitFences } from '../src/screens/ChatParts';
import app from '../app.json';

describe('theme', () => {
  it('maps every role in both themes to a colour React Native can paint', () => {
    for (const t of ['light', 'dark'] as const) for (const r of ROLES) expect(PALETTES[t][r]).toMatch(/^rgba\(\d+, \d+, \d+, [\d.]+\)$/);
    expect(PALETTES.light.background).not.toBe(PALETTES.dark.background);
    expect(PALETTES.dark.scrim).toMatch(/^rgba\(0, 0, 0, 0\.55\)$/);
    expect(PALETTES.light.scrim).toMatch(/^rgba\(0, 0, 0, 0\.4\)$/);
  });

  it('has no purple anywhere (the tokens rule: hue 270-320 with chroma above the limit)', () => {
    for (const t of ['light', 'dark'] as const) {
      for (const r of [...ROLES, 'accent', 'accent-tint'] as const) {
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

  it('IDX-743: text on the accent button and the accent on the window read at 4.5:1 and 3:1 in both themes', () => {
    const rgb = (v: string) => parseColor(v.replace(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/, 'rgb($1 $2 $3 / $4)'));
    for (const t of ['light', 'dark'] as const) {
      const p: Palette = PALETTES[t];
      expect(contrast(rgb(p['on-accent']), rgb(p.accent))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(rgb(p.accent), rgb(p.background))).toBeGreaterThanOrEqual(3);
      expect(contrast(rgb(p.accent), rgb(p.card))).toBeGreaterThanOrEqual(3);
    }
  });

  it('IDX-1247: layered surfaces: every text level reads at 4.5:1 on the desk, the card, the composer and the sheet, in both themes', () => {
    const rgb = (v: string) => parseColor(v.replace(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/, 'rgb($1 $2 $3 / $4)'));
    const seen: Record<string, number> = {};
    for (const t of ['light', 'dark'] as const) {
      const p: Palette = PALETTES[t];
      for (const ink of ['foreground-strong', 'foreground', 'ink-2', 'ink-3'] as const) {
        for (const surface of ['background', 'raised', 'lift', 'bubble', 'popover'] as const) {
          // A translucent surface (the dark bubble is white at 7%) is read over the page, as it is drawn.
          const under = (v: string) => { const m = /rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/.exec(v)!; const al = Number(m[4]); if (al >= 1) return rgb(v); const bg = /rgba\((\d+), (\d+), (\d+)/.exec(p.background)!; return rgb(`rgba(${[1, 2, 3].map((i) => Math.round(Number(m[i]) * al + Number(bg[i]) * (1 - al))).join(', ')}, 1)`); };
          const ratio = contrast(rgb(p[ink]), under(p[surface]));
          seen[`${t} ${ink} on ${surface}`] = Number(ratio.toFixed(2));
          expect({ t, ink, surface, ok: ratio >= 4.5 }).toMatchObject({ ok: true });
        }
      }
      expect(contrast(rgb(p['well-foreground']), rgb(p.well))).toBeGreaterThanOrEqual(4.5);
    }
    // the page recedes: the desk is darker than every lifted fill in dark, and the composer is above the card
    const l = (v: string) => srgbToOklch(rgb(v)).l;
    const d = PALETTES.dark;
    expect(l(d.background)).toBeLessThan(l(d.raised));
    expect(l(d.raised)).toBeLessThan(l(d.lift));
    expect(l(d.well)).toBeLessThan(l(d.raised));
    expect(d['well-border']).toMatch(/, 0\)$/);
  });
});

describe('chat text', () => {
  it('splits fenced code blocks out of a reply and keeps the prose around them', () => {
    expect(splitFences('Run this:\n```sh\npnpm test\n```\nThen ship.')).toEqual([
      { code: false, text: 'Run this:', lang: '', open: false },
      { code: true, text: 'pnpm test', lang: 'sh', open: false },
      { code: false, text: 'Then ship.', lang: '', open: false },
    ]);
    expect(splitFences('no code here')).toEqual([{ code: false, text: 'no code here', lang: '', open: false }]);
    expect(splitFences('half ``` open')).toEqual([{ code: false, text: 'half ``` open', lang: '', open: false }]);
    expect(splitFences('```ts\nconst a = 1')).toEqual([{ code: true, text: 'const a = 1', lang: 'ts', open: true }]);
  });
});
