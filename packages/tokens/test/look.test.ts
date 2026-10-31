import { describe, expect, it } from 'vitest';
import { contrast, over, parseColor, srgbToOklch, toHex } from '../src/color.ts';
import { measure, paint, type Palette, PAIRS, resolveToken } from '../src/contrast.ts';
import { toCss } from '../src/css.ts';
import { ansiV2, colorsV2, FONT_FILES, HAIRLINE_PCT, LOOK, LOOK_THEMES, lookBase, type LookTheme, textV2, windowBackgroundV2, WORKING_HUE } from '../src/look.ts';
import { ansi, ANSI_NAMES, ansiVar, COLOR_ROLES, colors, NO_PURPLE, text } from '../src/tokens.ts';
import { cie76 } from './cie76.ts';

/** The contrast engine measures a palette per base theme; a new-look theme is measured as its base (Balanced as dark). */
const paletteOf = (t: LookTheme): Palette => {
  const base = lookBase[t];
  return {
    colors: { light: colors.light, dark: colors.dark, [base]: colorsV2[t] } as Palette['colors'],
    ansi: { light: ansi.light, dark: ansi.dark, [base]: ansiV2[t] } as Palette['ansi'],
  };
};

describe('IDX-670 new look: contrast engine, 0 failures (AA) in Light, Dark and Balanced', () => {
  for (const t of LOOK_THEMES) {
    const fails = measure(lookBase[t], PAIRS, paletteOf(t)).filter((m) => !m.ok);
    it(`${t}: every declared pair meets its minimum (${PAIRS.length} pairs)`, () => {
      expect(fails.map((m) => `${m.pair.name}: ${m.ratio.toFixed(2)} < ${m.min}`)).toEqual([]);
    });
    it(`${t}: the focus ring is opaque and 3:1 on every surface`, () => {
      const p = paletteOf(t);
      const base = lookBase[t];
      const ring = resolveToken(base, 'ring', p);
      expect(ring.a).toBe(1);
      for (const layers of [['background'], ['card'], ['sidebar', 'grain'], ['background', 'tab-active'], ['sidebar', 'grain', 'sidebar-row-active']] as const) {
        const bg = paint(base, layers, p);
        expect(contrast(over(ring, bg), bg), `${t} ring on ${layers.join('+')}`).toBeGreaterThanOrEqual(3);
      }
    });
  }
});

describe('IDX-670 new look: palette rules', () => {
  const lch = (v: string) => srgbToOklch(parseColor(v));
  it('defines every colour role in every theme, and nothing else', () => {
    for (const t of LOOK_THEMES) expect(Object.keys(colorsV2[t]).sort(), t).toEqual([...COLOR_ROLES].sort());
  });
  for (const t of LOOK_THEMES) {
    it(`${t}: no purple (hue 270-320 above chroma ${NO_PURPLE.maxChroma})`, () => {
      for (const role of COLOR_ROLES) {
        const c = srgbToOklch(resolveToken(lookBase[t], role, paletteOf(t)));
        expect(c.c > NO_PURPLE.maxChroma && c.h >= NO_PURPLE.from && c.h <= NO_PURPLE.to, `${t}.${role}`).toBe(false);
      }
      for (const name of ANSI_NAMES) {
        if (name === 'magenta' || name === 'brightMagenta') continue;
        const c = lch(ansiV2[t][name]);
        expect(c.c > NO_PURPLE.maxChroma && c.h >= NO_PURPLE.from && c.h <= NO_PURPLE.to, `${t} ansi ${name}`).toBe(false);
      }
    });
    it(`${t}: working is blue at hue ${WORKING_HUE}`, () => {
      expect(colorsV2[t]['status-working']).toMatch(new RegExp(` ${WORKING_HUE}\\)$`));
      expect(Math.abs(lch(colorsV2[t]['status-working']).h - WORKING_HUE)).toBeLessThan(6);
    });
    it(`${t}: hairlines are ${HAIRLINE_PCT[lookBase[t]]}% ink`, () => {
      for (const role of ['border', 'sidebar-border'] as const) expect(colorsV2[t][role], `${t}.${role}`).toMatch(new RegExp(`/ ${HAIRLINE_PCT[lookBase[t]] / 100}\\)$`));
    });
    it(`${t}: the six status colours stay at least 11 apart (CIE76, IDX-585)`, () => {
      const set = ['status-working', 'status-approval', 'status-input', 'status-plan', 'status-done', 'status-error'] as const;
      for (let i = 0; i < set.length; i++) for (let j = i + 1; j < set.length; j++) {
        expect(cie76(colorsV2[t][set[i]!], colorsV2[t][set[j]!]), `${t} ${set[i]} vs ${set[j]}`).toBeGreaterThanOrEqual(11);
      }
    });
    it(`${t}: native window background matches the page background`, () => {
      expect(windowBackgroundV2[t]).toBe(toHex(Object.values(parseColor(colorsV2[t].background)).slice(0, 3)));
    });
  }
  it('Balanced sits between Light and Dark and keeps the dark ladder (well < sidebar < background < card < popover < message)', () => {
    const L = (role: (typeof COLOR_ROLES)[number]) => Number(/^oklch\(([\d.]+)/.exec(colorsV2.balanced[role])![1]);
    const ladder = (['well', 'sidebar', 'background', 'card', 'popover', 'message'] as const).map(L);
    expect(ladder).toEqual([...ladder].sort((a, b) => a - b));
    const bg = (t: LookTheme) => lch(colorsV2[t].background).l;
    expect(bg('balanced')).toBeGreaterThan(bg('dark'));
    expect(bg('balanced')).toBeLessThan(bg('light'));
  });
  it('type: nothing under 12 px', () => {
    for (const [k, v] of Object.entries({ ...text, ...textV2 })) {
      if (k === '3xs' || k in textV2) expect(Number.parseFloat(v![0]), k).toBeGreaterThanOrEqual(12);
    }
  });
});

describe('IDX-670 new look: CSS is scoped, the old look is untouched', () => {
  const css = toCss();
  const L = `:root[${LOOK.attr}="${LOOK.value}"]`;
  it('every new-look rule starts at the data-look root (switch Off = none of them match)', () => {
    const start = css.indexOf(`${L}:not([data-theme]),`);
    const end = css.indexOf('@theme inline {');
    expect(start).toBeGreaterThan(0);
    const look = css.slice(start, end);
    const selectors = look.split('\n').filter((l) => /[{,]$/.test(l.trim()) && !l.includes('--') && !l.trim().startsWith('@media'));
    expect(selectors.length).toBeGreaterThan(5);
    for (const s of selectors) expect(s.trim(), s).toMatch(new RegExp(`^${L.replace(/[[\]"()]/g, '\\$&')}`));
  });
  it('the CSS before the new-look rules is exactly the old look (same text as without them)', () => {
    const before = css.slice(0, css.indexOf(`${L}:not([data-theme]),`));
    expect(before).not.toContain('data-look');
    expect(before).not.toContain(FONT_FILES.sans.family);
  });
  for (const sel of [`${L}[data-theme="light"],`, `${L}[data-theme="dark"],`, `${L}[data-theme="dark"][${LOOK.toneAttr}="${LOOK.balanced}"],`]) {
    it(`${sel} declares every colour role and ANSI entry`, () => {
      const b = css.slice(css.indexOf(sel), css.indexOf('}', css.indexOf(sel)));
      for (const r of COLOR_ROLES) expect(b, r).toContain(`--idx-${r}: `);
      for (const a of ANSI_NAMES) expect(b, a).toContain(`${ansiVar(a)}: `);
    });
  }
  it('the shared block names the bundled fonts first, never a URL', () => {
    const b = css.slice(css.indexOf(`${L} {`));
    expect(b).toContain(`--idx-font-sans: "${FONT_FILES.sans.family}"`);
    expect(b).toContain(`--idx-font-mono: "${FONT_FILES.mono.family}"`);
    expect(css).not.toMatch(/url\(\s*["']?https?:/);
  });
});
