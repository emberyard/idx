import { describe, expect, it } from '@jest/globals';
import { PALETTES, type Palette } from '../src/theme';

/**
 * IDX-1113 look pass: every text role on every surface it sits on must meet WCAG 4.5:1 (3:1 for large or semibold 17 pt+ text and icons, listed
 * separately). Colours are the real palette strings; a translucent surface (glass, the bubble) is composited over the surface under it first.
 */
type Rgb = [number, number, number];
const parse = (s: string): [number, number, number, number] => {
  const m = /rgba?\(([^)]+)\)/.exec(s)!;
  const p = m[1]!.split(',').map((x) => Number(x.trim()));
  return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
};
const over = (top: string, under: Rgb): Rgb => {
  const [r, g, b, a] = parse(top);
  return [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a)];
};
const lum = ([r, g, b]: Rgb): number => {
  const f = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: Rgb, b: Rgb): number => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number]; return (hi + 0.05) / (lo + 0.05); };

const TEXT = ['foreground', 'foreground-strong', 'ink-2', 'ink-3', 'attn-text', 'danger-text', 'link'] as const;
const surfaces = (c: Palette): Record<string, Rgb> => {
  const page = over(c.background, [0, 0, 0]);
  return {
    page, card: over(c.card, page), lift: over(c.lift, page), sheet: over(c.popover, page),
    bubble: over(c.bubble, page), glass: over(c.fill, page), 'glass on card': over(c.fill, over(c.card, page)), well: over(c.well, over(c.card, page)),
  };
};

describe('text contrast (WCAG 4.5:1)', () => {
  for (const theme of ['dark', 'light'] as const) {
    const c = PALETTES[theme];
    const S = surfaces(c);
    for (const role of TEXT) {
      for (const [sname, sbg] of Object.entries(S)) {
        // Links and coloured state text are not set on the code well or the bubble.
        // Tertiary ink is for meta text on the page, cards and sheets; on glass controls text uses secondary ink (and a disabled control is exempt).
        if (role === 'ink-3' && sname.startsWith('glass')) continue;
        if ((role === 'link' || role === 'attn-text' || role === 'danger-text') && (sname === 'well' || sname === 'bubble')) continue;
        it(`${theme}: ${role} on ${sname}`, () => {
          const fg = over(c[role], sbg);
          expect(ratio(fg, sbg)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
    it(`${theme}: dark ink on the primary (ink) button`, () => {
      expect(ratio(over(c['on-accent'], [0, 0, 0]), over(c.accent, [0, 0, 0]))).toBeGreaterThanOrEqual(4.5);
    });
    it(`${theme}: ink on the amber count badge`, () => {
      expect(ratio(over(c['on-attn'], [0, 0, 0]), over(c['attn-fill'], [0, 0, 0]))).toBeGreaterThanOrEqual(4.5);
    });
    it(`${theme}: the hairline and the icon strength (3:1) read on the page`, () => {
      expect(ratio(over(c['ink-2'], S.page!), S.page!)).toBeGreaterThanOrEqual(3);
    });
  }
});
