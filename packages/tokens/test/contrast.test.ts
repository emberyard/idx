import { describe, expect, it } from 'vitest';
import { contrast, over, parseColor } from '../src/color.ts';
import { MIN, measure, PAIRS, paint, resolveToken } from '../src/contrast.ts';
import { ANSI_NAMES, ansiVar, COLOR_ROLES, colors, effect } from '../src/tokens.ts';
import { toCss } from '../src/css.ts';

describe('colour maths', () => {
  it('matches the WCAG reference ratios', () => {
    expect(contrast(parseColor('#000'), parseColor('#fff'))).toBeCloseTo(21, 5);
    expect(contrast(parseColor('#777777'), parseColor('#ffffff'))).toBeCloseTo(4.48, 2);
  });
  it('parses hex, rgba (both forms) and oklch with alpha', () => {
    expect(parseColor('rgba(255,255,255,0.5)').a).toBe(0.5);
    expect(parseColor('rgb(40 30 10 / 0.05)').a).toBeCloseTo(0.05);
    expect(parseColor('oklch(1 0 0 / 0.1)').a).toBeCloseTo(0.1);
    expect(parseColor('oklch(0.5 0.1 20 / 1.5)').a).toBe(1);
    expect(parseColor('oklch(0.5 0.1 20 / 150%)').a).toBe(1);
    expect(parseColor('oklch(0.5 0.1 20 / -0.2)').a).toBe(0);
    expect(parseColor('#ffffff80').a).toBeCloseTo(0.5, 2);
  });
  it('composites white at 50% over black to mid-grey', () => {
    expect(over({ r: 1, g: 1, b: 1, a: 0.5 }, { r: 0, g: 0, b: 0, a: 1 }).r).toBeCloseTo(0.5);
  });
  it('resolves color-mix tints through the token they reference', () => {
    expect(resolveToken('dark', 'attn-surface').a).toBeCloseTo(0.14);
    expect(resolveToken('dark', 'warning-surface').a).toBeCloseTo(0.14); // the old name is an alias
    expect(() => paint('dark', ['hover'])).toThrow(/not opaque/);
  });
  it('quantises paint to 8-bit sRGB like the screen', () => {
    const c = paint('light', ['sidebar', 'grain']);
    for (const v of [c.r, c.g, c.b]) expect(Math.abs(v * 255 - Math.round(v * 255))).toBeLessThan(1e-9);
  });
  it('draws no grain (IDX-1183): a painted sidebar is exactly its token, so the Needs-you group cannot become a third fill', () => {
    expect(paint('dark', ['sidebar', 'grain'])).toEqual(paint('dark', ['sidebar']));
    expect(paint('light', ['sidebar', 'grain'])).toEqual(paint('light', ['sidebar']));
    expect(effect['grain-opacity']).toBe('0');
  });
});

describe('contrast rules (both themes)', () => {
  it('declares the surface map with the agreed minimums', () => {
    expect(MIN).toEqual({ text: 4.5, secondary: 3, ui: 3, step: 1.08 });
    expect(PAIRS.length).toBeGreaterThan(80);
  });
  for (const t of ['dark', 'light'] as const) {
    for (const m of measure(t)) {
      // Unrounded ratio of 8-bit-quantised paint (what the screen shows), never a rounded display value.
      if (m.pair.max !== undefined) {
        it(`${t}: ${m.pair.name} < ${m.pair.max}`, () => expect(m.ratio, `${t} ${m.pair.name}`).toBeLessThan(m.pair.max!));
      } else {
        it(`${t}: ${m.pair.name} ≥ ${m.min}`, () => expect(m.ratio, `${t} ${m.pair.name}`).toBeGreaterThanOrEqual(m.min));
      }
    }
  }
});

describe('every token exists in both themes', () => {
  const css = toCss();
  const block = (sel: string) => css.slice(css.indexOf(sel), css.indexOf('}', css.indexOf(sel)));
  for (const sel of [':root,\n[data-theme="light"] {', '[data-theme="dark"] {', ':root:not([data-theme]) {']) {
    it(`${sel.split('\n').at(-1)} declares every colour role and ANSI entry`, () => {
      const b = block(sel);
      for (const r of COLOR_ROLES) expect(b, r).toContain(`--idx-${r}: `);
      for (const a of ANSI_NAMES) expect(b, a).toContain(`${ansiVar(a)}: `);
    });
  }
  it('has identical role sets in the light and dark tables', () => {
    expect(Object.keys(colors.light).sort()).toEqual(Object.keys(colors.dark).sort());
  });
});

describe('IDX-601: focus ring contrast (WCAG 1.4.11, 3:1 against every adjacent surface)', () => {
  const surfaces = [['background'], ['card'], ['sidebar', 'grain'], ['background', 'tab-active'], ['sidebar', 'grain', 'sidebar-row-active'], ['background', 'hover']] as const;
  for (const theme of ['light', 'dark'] as const) {
    for (const layers of surfaces) {
      it(`${theme}: ring on ${layers.join(' + ')} is at least 3:1`, () => {
        const ring = resolveToken(theme, 'ring');
        expect(ring.a).toBe(1); // a translucent ring would make the ratio depend on what is behind it
        const bg = paint(theme, layers);
        expect(contrast(over(ring, bg), bg)).toBeGreaterThanOrEqual(3);
      });
    }
  }
});
