import { contrast, over, parseColor, type Rgba, withAlpha } from './color.ts';
import { ansi, ANSI_NAMES, type AnsiName, colors, type ColorRole, type ThemeName } from './tokens.ts';

/** A token name: a colour role or an ANSI entry (`ansi-red`, `ansi-brightBlue`). */
export type TokenRef = ColorRole | `ansi-${AnsiName}`;

/** A colour table shaped like `colors` + `ansi` (lets an audit measure an older palette with the same pairs). */
export interface Palette { colors: Record<ThemeName, Record<string, string>>; ansi: Record<string, string> }
const CURRENT: Palette = { colors, ansi };

const raw = (t: ThemeName, ref: TokenRef, p: Palette): string => {
  const v = ref.startsWith('ansi-') ? p.ansi[ref.slice(5)] : p.colors[t][ref];
  if (v === undefined) throw new Error(`unknown token ${ref} (${t})`);
  return v;
};

/** Resolves a token to a colour (alpha kept), following `var(--idx-*)` and `color-mix(… N%, transparent)`. */
export function resolveToken(t: ThemeName, ref: TokenRef, p: Palette = CURRENT): Rgba {
  const v = raw(t, ref, p).trim();
  const mix = /^color-mix\(in srgb, var\(--idx-([\w-]+)\) ([\d.]+)%, transparent\)$/.exec(v);
  if (mix) return withAlpha(resolveToken(t, mix[1] as TokenRef, p), Number(mix[2]) / 100);
  const alias = /^var\(--idx-([\w-]+)\)$/.exec(v);
  if (alias) return resolveToken(t, alias[1] as TokenRef, p);
  return parseColor(v);
}

/** A layer: a token, optionally scaled like Tailwind's `token/NN` (alpha × NN%). */
export type Layer = TokenRef | [TokenRef, number];

/** Paints `layers` bottom-up (the first must be opaque) and returns the visible colour. */
export function paint(t: ThemeName, layers: readonly Layer[], p: Palette = CURRENT): Rgba {
  let acc: Rgba | null = null;
  for (const l of layers) {
    const [ref, pct] = typeof l === 'string' ? [l, 100] : l;
    const c = withAlpha(resolveToken(t, ref, p), pct / 100);
    acc = acc ? over(c, acc) : c;
  }
  if (!acc || acc.a < 0.999) throw new Error(`paint(${t}): base layer of [${layers.join(', ')}] is not opaque`);
  return acc;
}

export type PairKind = 'text' | 'secondary' | 'ui' | 'step';
/** Minimum ratio per kind: body text 4.5, large/secondary text 3, UI glyphs/focus 3, layer separation 1.08. */
export const MIN: Record<PairKind, number> = { text: 4.5, secondary: 3, ui: 3, step: 1.08 };

export interface Pair {
  /** What a reviewer sees, e.g. "sidebar row title on selected row". */
  name: string;
  kind: PairKind;
  fg: readonly Layer[];
  bg: readonly Layer[];
  /** Only check in these themes (default: both). */
  themes?: readonly ThemeName[];
  /** Override the kind's minimum. */
  min?: number;
}

const T = (name: string, fg: Layer, bg: readonly Layer[], kind: PairKind = 'text', extra: Partial<Pair> = {}): Pair =>
  ({ name, kind, fg: [...bg, fg], bg, ...extra });
const S = (name: string, layer: readonly Layer[], base: readonly Layer[], extra: Partial<Pair> = {}): Pair =>
  ({ name, kind: 'step', fg: layer, bg: base, ...extra });

const pop = ['popover'] as const;
const menuRow = ['popover', 'hover'] as const;

/** The declared surface map: every text/surface and surface/surface pair the UI paints. */
export const PAIRS: readonly Pair[] = [
  // Window, transcript
  T('body text on window', 'foreground', ['background']),
  T('heading text on window', 'foreground-strong', ['background']),
  T('muted text on window', 'muted-foreground', ['background']),
  T('user bubble text', 'foreground', ['background', 'message']),
  T('muted text on card', 'muted-foreground', ['card']),
  T('body text on card', 'foreground', ['card']),
  T('inline code text', 'foreground', ['background', 'hover']),
  T('work-row text (foreground/80)', ['foreground', 80], ['background']),
  T('placeholder (muted/70)', ['muted-foreground', 70], ['card'], 'secondary'),
  T('subtle text (labels, placeholders) on window', 'subtle-foreground', ['background'], 'secondary'),
  T('subtle text on card', 'subtle-foreground', ['card'], 'secondary'),
  T('file tree: ignored entry on hovered row', 'subtle-foreground', ['background', 'hover'], 'secondary'),
  S('user bubble vs window', ['background', 'message'], ['background']),
  S('card vs window', ['card'], ['background']),
  S('popover vs window', ['popover'], ['background']),
  S('hover fill vs window', ['background', 'hover'], ['background']),
  S('hover fill vs card', ['card', 'hover'], ['card']),
  S('border vs window', ['background', 'border'], ['background'], { min: 1.2 }),
  S('border vs card', ['card', 'border'], ['card'], { min: 1.2 }),
  S('input border vs window', ['background', 'input'], ['background'], { min: 1.35 }),
  // Sidebar
  S('sidebar vs window', ['sidebar'], ['background']),
  T('sidebar title', 'sidebar-foreground', ['sidebar']),
  T('sidebar title (sidebar-foreground/90)', ['sidebar-foreground', 90], ['sidebar']),
  T('sidebar meta', 'sidebar-muted-foreground', ['sidebar']),
  T('sidebar meta on selected row', 'sidebar-muted-foreground', ['sidebar', 'sidebar-row-active']),
  T('sidebar meta on hovered row', 'sidebar-muted-foreground', ['sidebar', 'sidebar-row-hover']),
  T('sidebar title on selected row', 'sidebar-foreground', ['sidebar', 'sidebar-row-active']),
  T('sidebar detail (muted/80) on selected row', ['sidebar-muted-foreground', 80], ['sidebar', 'sidebar-row-active'], 'secondary'),
  T('group header', 'sidebar-subtle-foreground', ['sidebar'], 'secondary'),
  T('sidebar subtle on selected row', 'sidebar-subtle-foreground', ['sidebar', 'sidebar-row-active'], 'secondary'),
  S('sidebar row hover vs sidebar', ['sidebar', 'sidebar-row-hover'], ['sidebar'], { min: 1.06 }),
  S('sidebar row selected vs sidebar', ['sidebar', 'sidebar-row-active'], ['sidebar']),
  S('sidebar row selected vs hover', ['sidebar', 'sidebar-row-active'], ['sidebar', 'sidebar-row-hover'], { min: 1.04 }),
  // Status dots (non-text: 3:1 against the sidebar and the selected row)
  ...(['status-working', 'status-approval', 'status-input', 'status-done', 'status-error'] as const).flatMap((s) => [
    T(`${s} dot on sidebar`, s, ['sidebar'], 'ui'),
    T(`${s} dot on selected row`, s, ['sidebar', 'sidebar-row-active'], 'ui'),
  ]),
  T('status-idle dot on sidebar', 'status-idle', ['sidebar'], 'ui', { min: 2.4 }),
  // Accent, focus, destructive
  T('text on primary button', 'primary-foreground', ['primary']),
  T('text on hovered primary', 'primary-foreground', ['primary-hover']),
  T('text on destructive button', 'primary-foreground', ['error']),
  T('send button vs window', 'primary', ['background'], 'ui'),
  T('send button vs composer', 'primary', ['background', ['card', 80]], 'ui'),
  T('focus ring on window', 'ring', ['background'], 'ui'),
  T('focus ring on card', 'ring', ['card'], 'ui'),
  T('focus ring on sidebar', 'ring', ['sidebar'], 'ui'),
  T('focus ring on popover', 'ring', ['popover'], 'ui'),
  T('error text (Bypass) on window', 'error-foreground', ['background']),
  T('error text (Bypass) on sidebar', 'error-foreground', ['sidebar']),
  T('success text on card', 'success-foreground', ['card']),
  T('info text on window', 'info-foreground', ['background']),
  T('tooltip text', 'background', ['foreground']),
  // Menus, palette, kbd
  T('menu item', 'foreground', pop),
  T('menu item highlighted', 'foreground', menuRow),
  T('menu description', 'muted-foreground', pop),
  T('menu description highlighted', 'muted-foreground', menuRow),
  T('menu label / palette placeholder', 'subtle-foreground', pop, 'secondary'),
  T('menu label on highlighted row', 'subtle-foreground', menuRow, 'secondary'),
  T('destructive menu item highlighted', 'error-foreground', menuRow),
  T('kbd hint', 'muted-foreground', ['popover', 'muted']),
  T('kbd hint on window', 'muted-foreground', ['background', 'muted']),
  S('menu highlight vs popover', menuRow, pop),
  S('segmented tab selected vs track', ['card', ['input', 40], 'popover'], ['card', ['input', 40]], { min: 1.04 }),
  S('palette vs dimmed window', pop, ['background', 'backdrop'], { min: 1.15 }),
  S('kbd chip vs popover', ['popover', 'muted'], pop, { min: 1.06 }),
  // Permission card (amber tint, not gold)
  T('permission title', 'warning-foreground', ['background', 'warning-surface']),
  T('permission description', 'muted-foreground', ['background', 'warning-surface']),
  T('permission body', 'foreground', ['background', 'warning-surface']),
  S('permission card vs window', ['background', 'warning-surface'], ['background'], { min: 1.06 }),
  S('permission border vs window', ['background', 'warning-border'], ['background'], { min: 1.5 }),
  T('badge warning', 'warning-foreground', ['sidebar', 'warning-surface']),
  T('badge error', 'error-foreground', ['background', 'error-surface']),
  T('badge success', 'success-foreground', ['background', 'success-surface']),
  T('badge info', 'info-foreground', ['background', 'info-surface']),
  // Code wells, syntax, diff
  S('code well vs window', ['well'], ['background']),
  S('code well vs card', ['well'], ['card']),
  T('code text', 'well-foreground', ['well']),
  T('code muted (line numbers, lang)', 'well-muted', ['well']),
  ...(['syntax-keyword', 'syntax-string', 'syntax-comment', 'syntax-function', 'syntax-constant', 'syntax-parameter', 'syntax-punctuation'] as const)
    .map((s) => T(`${s} on well`, s, ['well'])),
  T('diff added text', 'well-foreground', ['well', 'diff-add-surface']),
  T('diff removed text', 'well-foreground', ['well', 'diff-del-surface']),
  T('diff line no. on added', 'well-muted', ['well', 'diff-add-surface'], 'secondary'),
  T('diff line no. on removed', 'well-muted', ['well', 'diff-del-surface'], 'secondary'),
  T('diff add bar', 'diff-add', ['well'], 'ui'),
  T('diff del bar', 'diff-del', ['well'], 'ui'),
  S('diff added row vs well', ['well', 'diff-add-surface'], ['well'], { min: 1.15 }),
  S('diff removed row vs well', ['well', 'diff-del-surface'], ['well'], { min: 1.15 }),
  S('diff empty cell vs well', ['well', 'well-raised'], ['well']),
  // Terminal (ANSI on the well)
  ...ANSI_NAMES.filter((a) => a !== 'black').map((a) =>
    T(`ANSI ${a} on terminal`, `ansi-${a}` as TokenRef, ['well'], a === 'brightBlack' ? 'secondary' : 'text')),
  // Scrollbars
  S('scrollbar thumb vs window', ['background', 'scrollbar-thumb'], ['background'], { min: 1.3 }),
];

export interface Measured { pair: Pair; theme: ThemeName; ratio: number; min: number; ok: boolean; fg: Rgba; bg: Rgba }

export function measure(t: ThemeName, pairs: readonly Pair[] = PAIRS, p: Palette = CURRENT): Measured[] {
  return pairs.filter((p) => !p.themes || p.themes.includes(t)).map((pair) => {
    const fg = paint(t, pair.fg, p);
    const bg = paint(t, pair.bg, p);
    const ratio = contrast(fg, bg);
    const min = pair.min ?? MIN[pair.kind];
    return { pair, theme: t, ratio, min, ok: ratio >= min, fg, bg };
  });
}
