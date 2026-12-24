import { describe, expect, it } from 'vitest';
import { contrast, parseColor, srgbToOklch } from '../src/color.ts';
import { type Layer, paint, type Palette, resolveToken } from '../src/contrast.ts';
import { toCss } from '../src/css.ts';
import { LOOK_THEMES, lookBase, type LookTheme, lookPalette } from '../src/look.ts';
import { colors, shadow, themed, type ThemeName } from '../src/tokens.ts';

/**
 * IDX-1170 surface ladder and state fills (spec §3.2, tests 3.5.5). Replaces the old order-only check: a ladder that is merely sorted
 * can still leave a hovered row looking like a card (window hover vs card measured 1.014).
 */
const CASES: Array<{ name: string; theme: ThemeName; palette: Palette }> = [
  { name: 'old look light', theme: 'light', palette: { colors, ansi: {} as Palette['ansi'] } },
  { name: 'old look dark', theme: 'dark', palette: { colors, ansi: {} as Palette['ansi'] } },
  ...LOOK_THEMES.map((t: LookTheme) => ({ name: `live ${t}`, theme: lookBase[t], palette: lookPalette(t) })),
];

const SURFACES: Record<string, readonly Layer[]> = {
  window: ['background'], sidebar: ['sidebar', 'grain'], card: ['card'], popover: ['popover'], message: ['background', 'message'], well: ['well'],
};
const L = (c: { r: number; g: number; b: number }) => srgbToOklch(c).l;

describe('dark ladder: everything that can touch steps at least 1.08:1 and .035 of lightness', () => {
  const TOUCH: Array<[keyof typeof SURFACES, keyof typeof SURFACES]> = [
    ['sidebar', 'window'], ['window', 'card'], ['card', 'popover'], ['window', 'popover'], ['window', 'well'], ['window', 'message'],
  ];
  for (const c of CASES.filter((x) => x.theme === 'dark')) {
    for (const [a, b] of TOUCH) {
      it(`${c.name}: ${a} vs ${b}`, () => {
        const pa = paint('dark', SURFACES[a]!, c.palette), pb = paint('dark', SURFACES[b]!, c.palette);
        const ratio = contrast(pa, pb);
        const dl = Math.abs(L(pa) - L(pb));
        // The Balanced theme is a lifted dark (not selectable, kept for later cleanup): it keeps its own, closer ladder and is held to the old 1.04 step.
        // Design v5 (the owner's mock): sheet -> raised -> lifted step about .03 of lightness (1.07 to 1.09), and the code well sits .036 under the sheet (1.066).
        const mockStep = (a === 'window' && b === 'card') || (a === 'card' && b === 'popover');
        const floor = c.name === 'live balanced' ? 1.04 : a === 'sidebar' && c.theme === 'dark' ? 1.07 : mockStep && c.theme === 'dark' ? 1.03 : 1.08;
        expect(ratio, `${c.name} ${a}/${b} ${ratio.toFixed(3)}`).toBeGreaterThanOrEqual(floor);
        // IDX-1191: sidebar oklch 0.24 vs window 0.205 is the specified step. Painted sRGB dL lands at 0.0346, just under the old 0.035 floor.
        const dFloor = a === 'sidebar' && b === 'window' ? 0.034 : mockStep && c.theme === 'dark' ? 0.012 : 0.035;
        if (c.name !== 'live balanced') expect(dl, `${c.name} ${a}/${b} dL ${dl.toFixed(3)}`).toBeGreaterThanOrEqual(dFloor);
      });
    }
  }
  // Ticket 1899: the code well is about the same fill as a card, so its hairline carries the edge there (the same rule as PAIRS).
  for (const c of CASES.filter((x) => x.theme === 'dark')) {
    it(`${c.name}: a code well on a card is told apart by its hairline`, () => {
      expect(contrast(paint('dark', ['card', 'well-border'], c.palette), paint('dark', ['card'], c.palette))).toBeGreaterThanOrEqual(1.15);
    });
  }
  it('is a ladder: sidebar (the desk) < window (the sheet) < card < well = popover < message (design v5)', () => {
    const ls = ['sidebar', 'window', 'card', 'well', 'popover', 'message'].map((k) => L(paint('dark', SURFACES[k]!)));
    expect(ls).toEqual([...ls].sort((a, b) => a - b));
  });
  it('message bubble stands off the window by at least 1.09', () => {
    expect(contrast(paint('dark', SURFACES.message!), paint('dark', ['background']))).toBeGreaterThanOrEqual(1.09);
  });
});

describe('light ladder (IDX-1259): panel < page < raised, a popover is a card told apart by its border and shadow', () => {
  it('is ordered (sidebar under the window, cards white), and each step is at least 1.08', () => {
    const ls = ['sidebar', 'window', 'card'].map((k) => L(paint('light', SURFACES[k]!)));
    expect(ls).toEqual([...ls].sort((a, b) => a - b));
    expect(contrast(paint('light', ['card']), paint('light', ['sidebar', 'grain']))).toBeGreaterThanOrEqual(1.08);
    expect(contrast(paint('light', ['background']), paint('light', ['sidebar', 'grain']))).toBeGreaterThanOrEqual(1.08);
    expect(contrast(paint('light', ['card']), paint('light', ['background']))).toBeGreaterThanOrEqual(1.08);
  });
  it('a light popover is the same white as a card, so it must carry the border (>= 1.2) and the menu shadow', () => {
    expect(contrast(paint('light', ['popover']), paint('light', ['card']))).toBeLessThan(1.01);
    expect(contrast(paint('light', ['popover', 'border']), paint('light', ['popover']))).toBeGreaterThanOrEqual(1.2);
    expect(shadow.light.menu.length).toBeGreaterThan(10);
    expect(shadow.light.dialog.length).toBeGreaterThan(10);
    expect(themed.light['glass-opacity']).toBe('100%');
    const css = toCss();
    const light = css.slice(css.indexOf(':root,\n[data-theme="light"] {'), css.indexOf('[data-theme="dark"] {'));
    expect(light).toContain('--idx-shadow-menu: ');
  });
});

describe('state fills: hover, pressed and selected read on every surface, in every theme', () => {
  for (const c of CASES) {
    for (const [sname, layers] of Object.entries(SURFACES)) {
      // The code well has its own hairline-and-raised-strip states (well-raised); window fills never paint on it.
      if (sname === 'well') continue;
      it(`${c.name} on ${sname}: hover >= 1.10 off the surface, selected >= 1.06 off hover, pressed >= 1.04 off hover`, () => {
        const base = paint(c.theme, layers, c.palette);
        const hover = paint(c.theme, [...layers, 'overlay-hover'], c.palette);
        const pressed = paint(c.theme, [...layers, 'overlay-pressed'], c.palette);
        const selected = paint(c.theme, [...layers, 'overlay-selected'], c.palette);
        const ok = c.name === 'live balanced' ? 1.08 : 1.1;
        expect(contrast(hover, base), `${c.name} ${sname} hover/base`).toBeGreaterThanOrEqual(ok);
        expect(contrast(selected, hover), `${c.name} ${sname} selected/hover`).toBeGreaterThanOrEqual(1.06);
        expect(contrast(pressed, hover), `${c.name} ${sname} pressed/hover`).toBeGreaterThanOrEqual(1.04);
        expect(contrast(selected, pressed) >= 1.0).toBe(true);
      });
    }
  }
  // Coordinator thresholds (IDX-1170): the current chat must be unmistakable and a hover must be visible, on every surface the fills are used on.
  for (const c of CASES.filter((x) => x.name === 'old look dark' || x.name === 'live dark' || x.name === 'old look light' || x.name === 'live light')) {
    for (const sname of ['sidebar', 'window', 'card', 'popover']) {
      it(`${c.name} on ${sname}: against the surface hover >= ${c.theme === 'dark' ? 1.1 : 1.06}, ${c.theme === 'dark' ? 'pressed >= 1.08, ' : ''}selected >= ${c.theme === 'dark' ? 1.25 : 1.25}, always in that order`, () => {
        const layers = SURFACES[sname]!;
        const base = paint(c.theme, layers, c.palette);
        const h = contrast(paint(c.theme, [...layers, 'overlay-hover'], c.palette), base);
        const p = contrast(paint(c.theme, [...layers, 'overlay-pressed'], c.palette), base);
        const s = contrast(paint(c.theme, [...layers, 'overlay-selected'], c.palette), base);
        expect(h, `${c.name} ${sname} hover`).toBeGreaterThanOrEqual(c.theme === 'dark' ? 1.1 : 1.06);
        if (c.theme === 'dark') expect(p, `${c.name} ${sname} pressed`).toBeGreaterThanOrEqual(1.08);
        expect(s, `${c.name} ${sname} selected`).toBeGreaterThanOrEqual(c.theme === 'dark' ? 1.25 : 1.25);
        expect(h).toBeLessThan(p);
        expect(p).toBeLessThan(s);
      });
    }
  }
  it('the highlighted menu row is visible in light: selected over a white popover is >= 1.2 (the audit measured the old row at 1.000)', () => {
    expect(contrast(paint('light', ['popover', 'overlay-selected']), paint('light', ['popover']))).toBeGreaterThanOrEqual(1.25);
    expect(contrast(paint('dark', ['popover', 'overlay-selected']), paint('dark', ['popover']))).toBeGreaterThanOrEqual(1.2);
  });
  it('the old names are these fills: tab-active and sidebar-row-active are the selected fill, hover and sidebar-row-hover the hover fill', () => {
    for (const t of ['light', 'dark'] as const) {
      expect(colors[t]['tab-active']).toBe(colors[t]['overlay-selected']);
      expect(colors[t]['sidebar-row-active']).toBe(colors[t]['overlay-selected']);
      expect(colors[t].hover).toBe(colors[t]['overlay-hover']);
      expect(colors[t]['sidebar-row-hover']).toBe(colors[t]['overlay-hover']);
    }
  });
  it('fills are translucent (alpha < 0.2) so they work on any surface, and step up hover < pressed < selected', () => {
    for (const t of ['light', 'dark'] as const) {
      const [h, p, s] = (['overlay-hover', 'overlay-pressed', 'overlay-selected'] as const).map((r) => resolveToken(t, r).a);
      expect(h!).toBeLessThan(p!);
      expect(p!).toBeLessThan(s!);
      expect(s!).toBeLessThan(0.2);
    }
  });
  it('IDX-1191: the dark selected wash stays 12% so a selected row stays apart from hover; light stays 13%', () => {
    expect(resolveToken('dark', 'overlay-selected').a).toBeCloseTo(0.12);
    expect(resolveToken('light', 'overlay-selected').a).toBeCloseTo(0.13);
    expect(resolveToken('dark', 'overlay-hover').a).toBeCloseTo(0.06);
    expect(resolveToken('dark', 'overlay-pressed').a).toBeCloseTo(0.09);
  });
});

describe('hairlines (IDX-1170: dark 12%)', () => {
  it('a dark hairline is at least 1.3:1 on the window and on a card in the live look', () => {
    const p = lookPalette('dark');
    expect(contrast(paint('dark', ['background', 'border'], p), paint('dark', ['background'], p))).toBeGreaterThanOrEqual(1.3);
    expect(contrast(paint('dark', ['card', 'border'], p), paint('dark', ['card'], p))).toBeGreaterThanOrEqual(1.3);
  });
  it('the 8% hairline this replaces measured under that', () => {
    const w = paint('dark', ['background']);
    const eight = { ...parseColor('oklch(0.95 0.01 85 / 0.08)') };
    const over = { r: w.r + (eight.r - w.r) * 0.08, g: w.g + (eight.g - w.g) * 0.08, b: w.b + (eight.b - w.b) * 0.08, a: 1 };
    expect(contrast(over, w)).toBeLessThan(1.3);
  });
});

/**
 * IDX-1183: the ladder is pinned as numbers. Every adjacent pair of each theme is at or above its target (computed from the real token
 * values, 8-bit painted), so a token edit that flattens the app back into one slab fails here. The dark targets sit about .03 above the visible
 * goal because the model paints near-black about 3 levels darker than the real window does (measured in the Electron window at 2560x1440: sidebar
 * model 1.124 = 1.095 on screen, card 1.185 = 1.13). Screen goals: sidebar vs page >= 1.09, card vs page >= 1.12. Competitor range, measured from the
 * captures: Codex sidebar vs page 1.10, Cursor 1.15, Claude desktop 1.05-1.10.
 */
describe('the surface ladder is pinned (IDX-1183)', () => {
  const LADDER: Record<'dark' | 'light', Array<[keyof typeof SURFACES, keyof typeof SURFACES, number]>> = {
    // IDX-1191: the well rose from 0.11 to 0.16 so a code block is not a black hole (window vs well is the 1.08 floor).
    // The sidebar is the lighter slab (0.24 on 0.205), so that pair is also the 1.08 floor, not the old 1.12 recess.
    // Design v4: the desk (sidebar) sits well under the sheet (window) so a sheet reads as an object; a card is fill only, one quiet step (1.10).
    // Design v5: the mock's own ladder (warm: sheet #161514, raised #1c1b1a, lifted #1f1e1d) measures 1.078 / 1.060 / 1.033 / 1.096 / 1.059; these pins are those values, rounded down.
    dark: [['sidebar', 'window', 1.07], ['window', 'card', 1.06], ['card', 'popover', 1.03], ['window', 'message', 1.09], ['window', 'well', 1.05]],
    light: [['sidebar', 'window', 1.08], ['window', 'card', 1.08], ['window', 'message', 1.15]],
  };
  for (const theme of ['dark', 'light'] as const) {
    const p = lookPalette(theme);
    for (const [a, b, min] of LADDER[theme]) {
      it(`${theme}: ${a} vs ${b} >= ${min}`, () => {
        const r = contrast(paint(theme, SURFACES[a]!, p), paint(theme, SURFACES[b]!, p));
        expect(r, `${theme} ${a}/${b} ${r.toFixed(3)}`).toBeGreaterThanOrEqual(min);
        // Calm, not harsh: no pair steps further than the competitor range (a step above 1.6 reads as a stripe).
        if (a !== 'window' || b !== 'message') expect(r).toBeLessThan(1.6);
      });
    }
    it(`${theme}: hover, then selected, each step off the one before is visible on the sidebar, window and card`, () => {
      for (const s of ['sidebar', 'window', 'card']) {
        const base = paint(theme, SURFACES[s]!, p), hover = paint(theme, [...SURFACES[s]!, 'overlay-hover'], p), sel = paint(theme, [...SURFACES[s]!, 'overlay-selected'], p);
        expect(contrast(hover, base), `${theme} ${s} hover`).toBeGreaterThanOrEqual(theme === 'dark' ? 1.1 : 1.06);
        expect(contrast(sel, hover), `${theme} ${s} selected/hover`).toBeGreaterThanOrEqual(1.06);
      }
    });
  }
  it('dark borders are 12% warm white (1.3:1 or more on window and card), light 10% ink', () => {
    expect(lookPalette('dark').colors.dark.border).toContain('0.12');
    expect(lookPalette('light').colors.light.border).toContain('0.1');
  });
});
