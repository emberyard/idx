import { contrast, COLOR_ROLES, type ColorRole, type Layer, lookPalette, MIN, paint, type Palette } from '@idx/tokens';
import { describe, expect, it } from 'vitest';

// Text painted at reduced opacity (`text-muted-foreground/70`, `/[.3]`, or `opacity-60` on an element that sets a
// text colour) bypasses the token contrast table, so every such use in the renderer is measured here on the
// surfaces it can sit on, in both themes (IDX-11). Body text (prose, labels, placeholders) needs 4.5:1; only
// captions (2xs/3xs type, kbd hints) may drop to 3:1.
const files = import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../test/**'], {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

const SURFACES: Record<'sidebar' | 'main', Layer[][]> = {
  sidebar: [['sidebar', 'grain'], ['sidebar', 'grain', 'sidebar-row-hover'], ['sidebar', 'grain', 'sidebar-row-active']],
  main: [['background'], ['card'], ['background', ['popover', 'glass']], ['background', ['popover', 'glass'], 'hover']],
};

interface OpacityText { cls: string; role: ColorRole; alpha: number; caption: boolean }

const pct = (s: string) => (s.startsWith('[') ? Number(s.slice(1, -1)) * (s.includes('%') ? 0.01 : 1) : Number(s) / 100);

/** Every class string with a text colour painted below full opacity. */
function findOpacityText(src: string): OpacityText[] {
  const out: OpacityText[] = [];
  for (const [str] of src.matchAll(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g)) {
    const opacity = /(?:^|[\s'"`])opacity-(\d+|\[[\d.]+%?\])(?=[\s'"`])/.exec(str);
    const elementAlpha = opacity ? pct(opacity[1]!) : 1;
    const caption = /\btext-(?:2xs|3xs)\b|<kbd|\bkbd\b/.test(str);
    for (const m of str.matchAll(/(?:^|[\s'"`:])text-([a-z-]+?)(?:\/(\d+|\[[\d.]+%?\]))?(?=[\s'"`])/g)) {
      const role = m[1]!;
      if (!(COLOR_ROLES as readonly string[]).includes(role)) continue;
      const alpha = (m[2] ? pct(m[2]) : 1) * elementAlpha;
      if (alpha < 1) out.push({ cls: m[0].trim(), role: role as ColorRole, alpha, caption });
    }
  }
  return out;
}

/** The palettes a window can paint: the old look (the default of `paint`) and the LIVE look (v2: on for every desktop window, IDX-1170). Worst case wins. */
const PALETTES: ReadonlyArray<{ theme: 'dark' | 'light'; palette?: Palette }> = [
  { theme: 'dark' }, { theme: 'light' }, { theme: 'dark', palette: lookPalette('dark') }, { theme: 'light', palette: lookPalette('light') },
];

function worstRatio(u: OpacityText): number {
  let worst = Infinity;
  for (const { theme: t, palette } of PALETTES) {
    // The ink on a primary fill (a primary button label, its key hint) is only ever painted on that fill.
    for (const bg of u.role === 'primary-foreground' ? ([['primary']] as Layer[][]) : SURFACES[u.role.startsWith('sidebar') ? 'sidebar' : 'main']) {
      worst = Math.min(worst, contrast(paint(t, [...bg, [u.role, u.alpha * 100]], palette), paint(t, bg, palette)));
    }
  }
  return worst;
}

describe('opacity-text guard (self-test on scratch sources)', () => {
  it('detects /NN, /[.3], opacity-NN and stacked variants', () => {
    const found = findOpacityText(`<p className="text-foreground/60">a</p><p className="hover:text-muted-foreground/[.3]">b</p>
      <span className="opacity-60 text-muted-foreground">c</span><i className="text-xs">d</i>`);
    expect(found.map((f) => [f.role, Math.round(f.alpha * 100)])).toEqual([['foreground', 60], ['muted-foreground', 30], ['muted-foreground', 60]]);
  });
  it('fails body text at foreground/60 (≈4:1 in light) and lets a 2xs caption use 3:1', () => {
    const [body] = findOpacityText('"text-sm text-foreground/60"');
    expect(body!.caption).toBe(false);
    expect(worstRatio(body!)).toBeLessThan(MIN.text);
    const [cap] = findOpacityText('"text-2xs text-muted-foreground/90"');
    expect(cap!.caption).toBe(true);
  });
});

const uses = Object.entries(files).flatMap(([path, src]) => findOpacityText(src).map((u) => ({ path, ...u })));

describe('opacity-modified text stays readable', () => {
  for (const u of uses) {
    const min = u.caption ? MIN.secondary : MIN.text;
    it(`${u.path} ${u.cls} (${u.caption ? 'caption' : 'body'}) ≥ ${min}:1 on its surfaces`, () => {
      expect(worstRatio(u)).toBeGreaterThanOrEqual(min);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// IDX-1170: every (text colour, surface colour) pair that sits on ONE element in the renderer is measured, not just the pairs someone
// remembered to declare. The audit found the declared list (packages/tokens/src/contrast.ts PAIRS) measuring classes the code no longer
// paints (menu highlight 1.000 in light, placeholder at /70). Pairs are found by co-occurrence of `text-<role>` and `bg-<role>` in one class
// string, base state only (a `hover:` or `dark:` variant is a different pair). Translucent surfaces are measured on every surface they can
// sit on; the live look and the old look are both measured and the worst wins.
// ---------------------------------------------------------------------------------------------------------------------------------
interface ElementPair { text: ColorRole; textAlpha: number; bg: ColorRole; bgAlpha: number; caption: boolean }

const PART = /^(text|bg)-([a-z0-9-]+?)(?:\/(\d+))?$/;
/** Every text-on-surface pair in `src`, from class strings with no variant prefix. */
export function findElementPairs(src: string): ElementPair[] {
  const out: ElementPair[] = [];
  for (const [str] of src.matchAll(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g)) {
    if (/[.,;] /.test(str)) continue; // prose, not a class list
    const toks = str.slice(1, -1).split(/\s+/).filter((t) => !t.includes(':'));
    const texts: Array<{ role: ColorRole; a: number }> = [], bgs: Array<{ role: ColorRole; a: number }> = [];
    for (const t of toks) {
      const m = PART.exec(t);
      if (!m || !(COLOR_ROLES as readonly string[]).includes(m[2]!)) continue;
      (m[1] === 'text' ? texts : bgs).push({ role: m[2] as ColorRole, a: m[3] ? Number(m[3]) / 100 : 1 });
    }
    const caption = /\btext-(?:2xs|3xs|caption)\b|<kbd|\bkbd\b/.test(str);
    for (const t of texts) for (const b of bgs) if (t.role !== b.role) out.push({ text: t.role, textAlpha: t.a, bg: b.role, bgAlpha: b.a, caption });
  }
  return out;
}

const OPAQUE_SURFACE = new Set<ColorRole>(['background', 'card', 'popover', 'well', 'message', 'primary', 'primary-hover', 'sidebar', 'foreground', 'danger-solid', 'error']);
const MAIN: Layer[][] = [['background'], ['card'], ['background', ['popover', 'glass']]];
const SIDE: Layer[][] = [['sidebar', 'grain']];

/** Lowest contrast of the text over its surface across themes, palettes and the surfaces the fill can sit on. */
function worstElementRatio(p: ElementPair): number {
  const onWell = p.bg.startsWith('well') || p.text.startsWith('well-');
  const onSidebar = p.bg.startsWith('sidebar') || p.text.startsWith('sidebar');
  const bases: Layer[][] = onWell ? [['well']] : onSidebar ? SIDE : MAIN;
  let worst = Infinity;
  for (const { theme, palette } of PALETTES) {
    for (const base of bases) {
      // An opaque fill at full strength is its own surface; anything else (a tint, a hover fill, a fill at /NN) is painted over the base.
      const surface: Layer[] = OPAQUE_SURFACE.has(p.bg) && p.bgAlpha === 1 ? (p.bg === 'sidebar' ? ['sidebar', 'grain'] : [p.bg]) : [...base, [p.bg, p.bgAlpha * 100]];
      worst = Math.min(worst, contrast(paint(theme, [...surface, [p.text, p.textAlpha * 100]], palette), paint(theme, surface, palette)));
    }
  }
  return worst;
}

/**
 * Pairs the audit found failing that are painted today. Each is owned by a lane that removes the pair; the test requires them to STILL fail, so
 * a fix deletes the line. A new failing pair must be fixed, never added here.
 */
const KNOWN_DEBT: Record<string, string> = {};

describe('element pairs: every text-on-surface pair painted on one element is measured (IDX-1170)', () => {
  it('finds pairs (self-test on scratch sources)', () => {
    const found = findElementPairs(`<p className="text-foreground bg-hover hover:bg-card">a</p><i className="rounded text-2xs text-muted-foreground bg-muted/40">b</i><b className="text-danger-text">c</b>`);
    expect(found.map((f) => `${f.text} on ${f.bg}${f.bgAlpha < 1 ? '/' + Math.round(f.bgAlpha * 100) : ''}${f.caption ? ' (caption)' : ''}`)).toEqual(['foreground on hover', 'muted-foreground on muted/40 (caption)']);
  });
  it('fails a pair that is too faint (scratch: muted text on a danger tint is fine, text-subtle on selection is measured)', () => {
    const [p] = findElementPairs('"text-warning bg-warning-surface"');
    expect(worstElementRatio(p!)).toBeLessThan(MIN.text); // amber glyph colour as text on its own tint: the reason `-text` exists
  });
  const seen = new Map<string, { n: number; pair: ElementPair; files: string[] }>();
  for (const [path, src] of Object.entries(files)) {
    for (const p of findElementPairs(src)) {
      const key = `${p.text}${p.textAlpha < 1 ? '/' + Math.round(p.textAlpha * 100) : ''} on ${p.bg}${p.bgAlpha < 1 ? '/' + Math.round(p.bgAlpha * 100) : ''}${p.caption ? ' (caption)' : ''}`;
      const e = seen.get(key) ?? { n: 0, pair: p, files: [] };
      e.n += 1;
      if (!e.files.includes(path)) e.files.push(path);
      seen.set(key, e);
    }
  }
  it('there are pairs to measure', () => { expect(seen.size).toBeGreaterThan(20); });
  for (const [key, { pair, files: where }] of seen) {
    const min = pair.caption ? MIN.secondary : MIN.text;
    const debt = KNOWN_DEBT[key.replace(' (caption)', '')];
    if (debt) {
      it(`${key} is known debt and still fails (${debt})`, () => { expect(worstElementRatio(pair), `${key} now passes: delete it from KNOWN_DEBT`).toBeLessThan(min); });
    } else {
      it(`${key} >= ${min}:1 on its surfaces (${where.length} file${where.length === 1 ? '' : 's'}, first ${where[0]!.replace('../', '')})`, () => { expect(worstElementRatio(pair)).toBeGreaterThanOrEqual(min); });
    }
  }
});

// Every button pair of the one button system, measured in both themes and both palettes: the label on the fill it sits on (4.5:1), over the sheet and over a raised card.
describe('button pairs (primary, secondary, destructive, disabled, key hint)', () => {
  const PAIRS: Array<{ name: string; ink: ColorRole; alpha: number; fill: Layer }> = [
    { name: 'primary label on the ink fill', ink: 'primary-foreground', alpha: 100, fill: 'primary' },
    { name: 'primary key hint (65%) on the ink fill', ink: 'primary-foreground', alpha: 65, fill: 'primary' },
    { name: 'secondary label on its faint fill', ink: 'foreground', alpha: 100, fill: 'overlay-hover' },
    { name: 'secondary label on its pressed fill', ink: 'foreground', alpha: 100, fill: 'overlay-selected' },
    { name: 'destructive text on its faint fill', ink: 'danger-text', alpha: 100, fill: 'overlay-hover' },
    { name: 'destructive text on its pressed fill', ink: 'danger-text', alpha: 100, fill: 'overlay-selected' },
    { name: 'disabled label (secondary ink) on the disabled fill', ink: 'muted-foreground', alpha: 100, fill: 'overlay-selected' },
    { name: 'filled red confirm label', ink: 'on-danger', alpha: 100, fill: 'danger-solid' },
  ];
  for (const p of PAIRS) {
    it(`${p.name} ≥ 4.5:1`, () => {
      for (const { theme: t, palette } of PALETTES) {
        const bases: Layer[][] = p.fill === 'primary' || p.fill === 'danger-solid' ? [[p.fill]] : [['background', p.fill], ['card', p.fill], ['background', ['popover', 'glass'], p.fill]];
        for (const base of bases) expect(contrast(paint(t, [...base, [p.ink, p.alpha]], palette), paint(t, base, palette))).toBeGreaterThanOrEqual(MIN.text);
      }
    });
  }
});
