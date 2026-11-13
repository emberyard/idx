import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrast } from '../src/color.ts';
import { type Layer, paint, resolveToken } from '../src/contrast.ts';
import { LOOK_THEMES, lookBase, type LookTheme, lookPalette } from '../src/look.ts';
import { COLOR_ROLES, type ColorRole, ios } from '../src/tokens.ts';

/**
 * IDX-1194. Every text colour that shares a class string, a CSS rule, or a mobile style object with a surface is measured
 * on the live look (light, dark, balanced). Body text is 4.5:1. A caption (12 px `type-caption` / `text-caption` / `text-2xs`)
 * and a status glyph are 3:1. A translucent fill with no opaque background in the same string is painted on the last opaque
 * surface in that function, or on the window. A wash of the text's own colour (the hint inside a primary button) is painted
 * on `primary`.
 */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const ROLES = new Set<string>(COLOR_ROLES);
const ROLE_RE = [...COLOR_ROLES].sort((a, b) => b.length - a.length).map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const OPAQUE = new Set(['background', 'sidebar', 'card', 'popover', 'message', 'well', 'primary', 'primary-hover', 'primary-pressed', 'danger-solid']);
const BODY = new Set(['foreground', 'foreground-strong', 'muted-foreground', 'subtle-foreground', 'sidebar-foreground', 'sidebar-muted-foreground', 'sidebar-subtle-foreground', 'primary-foreground', 'danger-text', 'attn-text', 'ok-text', 'on-danger', 'focus-text', 'well-foreground', 'well-muted', 'syntax-keyword', 'syntax-string', 'syntax-comment', 'syntax-function', 'syntax-constant', 'syntax-parameter', 'syntax-punctuation', 'diff-add', 'diff-del']);
const GLYPH = new Set(['danger', 'attn', 'ok', 'focus', 'project-icon', 'status-idle', 'diff-add', 'diff-del']);

interface Use { fg: ColorRole; fa: number; bg: Layer[]; min: number; src: string }

const uses = new Map<string, Use>();
function add(u: Use) {
  const key = `${u.min}|${u.fg}/${u.fa}|${u.bg.map((l) => (typeof l === 'string' ? l : l.join('/'))).join('+')}`;
  if (!uses.has(key)) uses.set(key, u);
}

function walk(dir: string, out: string[]) {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n.startsWith('.')) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx|ts|css)$/.test(n) && !/\.test\./.test(n) && !/\.stories\./.test(n)) out.push(p);
  }
}

function fromClass(s: string, src: string, lastOpaque: ColorRole | null, captionNear: boolean) {
  const re = new RegExp(`(?:^|[\\s"'\\\`])((?:[\\w.\\[\\]-]+:)*)(text|placeholder|bg)-(${ROLE_RE})(?:\\/(\\d+))?`, 'g');
  const hits: Array<{ prop: string; role: ColorRole; a: number; variant: boolean }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (!ROLES.has(m[3]!)) continue;
    const variant = (m[1] ?? '').length > 0 && !m[1]!.includes('placeholder:');
    hits.push({ prop: m[2] === 'placeholder' ? 'text' : m[2]!, role: m[3] as ColorRole, a: m[4] ? Number(m[4]) : 100, variant });
  }
  const base = hits.filter((h) => !h.variant);
  const bgs = base.filter((h) => h.prop === 'bg');
  const texts = base.filter((h) => h.prop === 'text' && (BODY.has(h.role) || GLYPH.has(h.role)));
  const opaque = bgs.filter((b) => OPAQUE.has(b.role) && b.a === 100);
  const overs = bgs.filter((b) => !(OPAQUE.has(b.role) && b.a === 100));
  const own = opaque.at(-1)?.role ?? null;
  if (!bgs.length || !texts.length) return own ?? lastOpaque;
  const cap = captionNear || /\b(?:type-caption|text-caption|text-2xs|text-3xs)\b/.test(s);
  for (const t of texts) {
    let layers: Layer[];
    if (own) layers = [own, ...overs.map((o) => (o.a === 100 ? o.role : [o.role, o.a] as Layer))];
    else if (overs.length === 1 && overs[0]!.role === t.role) layers = ['primary', [t.role, overs[0]!.a]];
    else if (t.role.startsWith('well') || overs.some((o) => o.role.startsWith('well'))) layers = ['well', ...overs.map((o) => (o.a === 100 ? o.role : [o.role, o.a] as Layer))];
    else if (t.role.startsWith('sidebar') || overs.some((o) => o.role.startsWith('sidebar'))) layers = ['sidebar', 'grain', ...overs.map((o) => (o.a === 100 ? o.role : [o.role, o.a] as Layer))];
    else layers = [lastOpaque ?? 'background', ...overs.map((o) => (o.a === 100 ? o.role : [o.role, o.a] as Layer))];
    const glyph = GLYPH.has(t.role) && !t.role.endsWith('-text');
    const min = cap || glyph || t.a < 80 ? 3 : 4.5;
    add({ fg: t.role, fa: t.a, bg: layers, min, src });
  }
  return own ?? lastOpaque;
}

function scanFile(file: string) {
  const src = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file);
  if (/\.(tsx|ts)$/.test(file)) {
    let last: ColorRole | null = null;
    let cursor = 0;
    const re = /(['"`])([^'"`\n]*)\1/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const between = src.slice(cursor, m.index);
      if (/\bfunction\b|\nexport const \w+ =/.test(between)) last = null;
      cursor = m.index + m[0].length;
      const near = /(?:type-caption|text-caption|text-2xs|text-3xs)/.test(src.slice(Math.max(0, m.index - 400), m.index));
      const next = fromClass(m[2]!, rel, last, near);
      if (next) last = next;
    }
  }
  if (file.endsWith('.css')) {
    for (const rule of src.split('}')) {
      const color = /(?:^|[;{\s])color\s*:\s*([^;]+)/.exec(rule);
      const bg = /(?:^|[;{\s])background(?:-color)?\s*:\s*([^;]+)/.exec(rule);
      if (!color || !bg) continue;
      const fgM = /var\(\s*--idx-(?:phone-)?([a-z0-9-]+)/.exec(color[1]!);
      const bgM = /var\(\s*--idx-(?:phone-)?([a-z0-9-]+)/.exec(bg[1]!);
      if (!fgM || !bgM || !ROLES.has(fgM[1]!) || !ROLES.has(bgM[1]!)) continue;
      const fg = fgM[1] as ColorRole;
      const b = bgM[1] as ColorRole;
      if (!BODY.has(fg) && !GLYPH.has(fg)) continue;
      const layers: Layer[] = OPAQUE.has(b) ? [b] : ['background', b];
      const min = GLYPH.has(fg) && !fg.endsWith('-text') ? 3 : 4.5;
      add({ fg, fa: 100, bg: layers, min, src: rel });
    }
  }
  if (rel.startsWith('apps/mobile/')) {
    const map: Record<string, { role: ColorRole; a?: number }> = {
      raised: { role: 'popover' }, accent: { role: 'primary' }, 'on-accent': { role: 'primary-foreground' },
      link: { role: 'focus-text' }, 'on-attn': { role: 'primary-foreground' }, 'attn-fill': { role: 'attn' },
      'diff-add': { role: 'ok', a: Math.round(ios.tintAlpha * 100) }, 'diff-del': { role: 'danger', a: Math.round(ios.tintAlpha * 100) },
    };
    const re = /\{[^{}]*color:\s*c(?:\.([A-Za-z][\w-]*)|\['([^']+)'\])[^{}]*backgroundColor:\s*c(?:\.([A-Za-z][\w-]*)|\['([^']+)'\])[^{}]*\}|\{[^{}]*backgroundColor:\s*c(?:\.([A-Za-z][\w-]*)|\['([^']+)'\])[^{}]*color:\s*c(?:\.([A-Za-z][\w-]*)|\['([^']+)'\])[^{}]*\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const fg0 = m[1] || m[2] || m[7] || m[8];
      const bg0 = m[3] || m[4] || m[5] || m[6];
      if (!fg0 || !bg0) continue;
      const fg = map[fg0]?.role ?? (ROLES.has(fg0) ? fg0 as ColorRole : null);
      const bgInfo = map[bg0];
      const bgRole = bgInfo?.role ?? (ROLES.has(bg0) ? bg0 as ColorRole : null);
      if (!fg || !bgRole || (!BODY.has(fg) && !GLYPH.has(fg))) continue;
      const bgLayer: Layer = bgInfo?.a ? [bgRole, bgInfo.a] : bgRole;
      const layers: Layer[] = OPAQUE.has(bgRole) && !bgInfo?.a ? [bgLayer] : ['background', bgLayer];
      const min = GLYPH.has(fg) && !String(fg).endsWith('-text') ? 3 : 4.5;
      add({ fg, fa: 100, bg: layers, min, src: rel });
    }
  }
}

const files: string[] = [];
for (const app of ['apps/renderer/src', 'apps/phone/src', 'apps/mobile/src']) walk(join(ROOT, app), files);
for (const f of files) scanFile(f);

// Changes.tsx paints the line number and the line on the code well, with an added or removed row tinted at ios.tintAlpha.
const diffTint = Math.round(ios.tintAlpha * 100);
for (const ink of ['well-muted', 'well-foreground'] as const) {
  for (const tone of ['danger', 'ok'] as const) {
    add({ fg: ink, fa: 100, bg: ['well', [tone, diffTint]], min: 4.5, src: 'apps/mobile/src/screens/Changes.tsx' });
  }
}

describe('IDX-1194 usage contrast: every text colour on the surface it is painted on', () => {
  it('derives pairs from the three apps', () => { expect(uses.size).toBeGreaterThan(30); });
  it('the iPhone link words use focus-text, the same role as the phone web', () => {
    const theme = readFileSync(join(ROOT, 'apps/mobile/src/theme.ts'), 'utf8');
    expect(theme).toContain("link: 'focus-text'");
    expect(theme).not.toContain("link: 'focus'");
  });
  for (const t of LOOK_THEMES) {
    const base = lookBase[t];
    const pal = lookPalette(t);
    it(`${t}: focus-text links clear 4.5:1 on the page, a card, a popover and a code well`, () => {
      for (const bg of [['background'], ['card'], ['popover'], ['well']] as const) {
        const r = contrast(paint(base, [...bg, 'focus-text'], pal), paint(base, bg, pal));
        expect(r, `${t} focus-text on ${bg.join('+')} ${r.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      }
    });
    for (const [key, u] of uses) {
      it(`${t}: ${u.fg} on ${u.bg.map((l) => (typeof l === 'string' ? l : l.join('/'))).join('+')} >= ${u.min} (${u.src})`, () => {
        const fg = paint(base, [...u.bg, [u.fg, u.fa]], pal);
        const bg = paint(base, u.bg, pal);
        const ratio = contrast(fg, bg);
        expect(ratio, `${key} ${t} ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(u.min);
      });
    }
  }
});

describe('IDX-1194: a translucent role is not used as an opaque base', () => {
  it('muted and secondary stay translucent, so a pair on them is painted over the page', () => {
    for (const t of ['light', 'dark'] as const) {
      expect(resolveToken(t, 'muted').a).toBeLessThan(1);
      expect(resolveToken(t, 'secondary').a).toBeLessThan(1);
    }
  });
});
