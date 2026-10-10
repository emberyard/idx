import { contrast, COLOR_ROLES, type ColorRole, type Layer, MIN, paint } from '@idx/tokens';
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

function worstRatio(u: OpacityText): number {
  let worst = Infinity;
  for (const t of ['dark', 'light'] as const) {
    for (const bg of SURFACES[u.role.startsWith('sidebar') ? 'sidebar' : 'main']) {
      worst = Math.min(worst, contrast(paint(t, [...bg, [u.role, u.alpha * 100]]), paint(t, bg)));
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
