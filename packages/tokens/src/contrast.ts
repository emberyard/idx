import { contrast, over, parseColor, type Rgba, withAlpha } from './color.ts';
import { ansi, ANSI_NAMES, type AnsiName, colors, type ColorRole, GRAIN_EFFECTIVE, themed, type ThemeName } from './tokens.ts';

/** A token name: a colour role or an ANSI entry (`ansi-red`, `ansi-brightBlue`). */
export type TokenRef = ColorRole | `ansi-${AnsiName}` | 'grain';

/** A colour table shaped like `colors` + `ansi` (lets an audit measure an older palette with the same pairs). */
export interface Palette { colors: Record<ThemeName, Record<string, string>>; ansi: Record<ThemeName, Record<string, string>> }
const CURRENT: Palette = { colors, ansi };

const raw = (t: ThemeName, ref: TokenRef, p: Palette): string => {
  const v = ref === 'grain' ? GRAIN_EFFECTIVE : ref.startsWith('ansi-') ? p.ansi[t][ref.slice(5)] : p.colors[t][ref];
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

/** A layer: a token, optionally scaled like Tailwind's `token/NN` (alpha × NN%), or `glass:` the theme's glass opacity. */
export type Layer = TokenRef | readonly [TokenRef, number | 'glass'];

/** The theme's floating-surface opacity in percent (`themed[t]['glass-opacity']`). */
export const glassPct = (t: ThemeName) => parseFloat(themed[t]['glass-opacity']);

/** Paint is 8-bit: every composite step is rounded to whole sRGB channel values, as the screen shows it. */
const q8 = (c: Rgba): Rgba => ({ r: Math.round(c.r * 255) / 255, g: Math.round(c.g * 255) / 255, b: Math.round(c.b * 255) / 255, a: c.a });

/** Paints `layers` bottom-up (the first must be opaque) and returns the visible colour. */
export function paint(t: ThemeName, layers: readonly Layer[], p: Palette = CURRENT): Rgba {
  let acc: Rgba | null = null;
  for (const l of layers) {
    const [ref, raw] = typeof l === 'string' ? [l, 100] : l;
    const pct = raw === 'glass' ? glassPct(t) : raw;
    const c = withAlpha(resolveToken(t, ref, p), pct / 100);
    acc = q8(acc ? over(c, acc) : c);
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
  /** An upper bound instead (a seam that must stay invisible). */
  max?: number;
}

const T = (name: string, fg: Layer, bg: readonly Layer[], kind: PairKind = 'text', extra: Partial<Pair> = {}): Pair =>
  ({ name, kind, fg: [...bg, fg], bg, ...extra });
const S = (name: string, layer: readonly Layer[], base: readonly Layer[], extra: Partial<Pair> = {}): Pair =>
  ({ name, kind: 'step', fg: layer, bg: base, ...extra });

/** Menus and ⌘K are glass: popover at the theme's glass opacity, here over the window. */
const pop: readonly Layer[] = ['background', ['popover', 'glass']];
/** A highlighted menu row paints `bg-tab-active` (= `overlay-selected`): IDX-1170 measures the class the code paints (the old pair measured `hover`, 1.23 dark / 1.13 light, while the row painted an opaque grey that was 1.000 in light). */
const menuRow: readonly Layer[] = [...pop, 'overlay-selected'];
const menuHover: readonly Layer[] = [...pop, 'overlay-hover'];

/** The declared surface map: every text/surface and surface/surface pair the UI paints. */
export const PAIRS: readonly Pair[] = [
  // Window, transcript
  T('body text on window', 'foreground', ['background']),
  T('heading text on window', 'foreground-strong', ['background']),
  T('muted text on window', 'muted-foreground', ['background']),
  T('user bubble text', 'foreground', ['background', 'message']),
  T('muted text on card', 'muted-foreground', ['card']),
  T('composer chip text (CLI, model, mode; a fixed CLI is not faded)', 'muted-foreground', ['card']),
  T('body text on card', 'foreground', ['card']),
  T('inline code text', 'foreground', ['background', 'overlay-hover']),
  T('work-row text (foreground/80)', ['foreground', 80], ['background']),
  // A placeholder is body-size text (4.5:1). Fields paint `placeholder:text-muted-foreground` or `placeholder:text-subtle-foreground`
  // at full strength (the old pair measured muted/70 at 3:1, a class nothing paints). The composer textarea paints
  // `placeholder:text-composer-placeholder` on the message slab (IDX-1191 gap B); other fields stay on subtle or muted.
  T('placeholder (muted) on window', 'muted-foreground', ['background']),
  T('placeholder (subtle) on card', 'subtle-foreground', ['card']),
  T('composer placeholder on the message slab', 'composer-placeholder', ['background', 'message']),
  // IDX-1259 r2: the message box is its own raised role.
  T('composer placeholder in the message box', 'composer-placeholder', ['background', 'composer']),
  T('composer text in the message box', 'foreground', ['background', 'composer']),
  T('composer chip text in the message box', 'muted-foreground', ['background', 'composer']),
  S('message box vs window', ['background', 'composer'], ['background']),
  S('message box hairline vs the box', ['composer', 'border'], ['composer'], { min: 1.2 }),
  T('placeholder (muted) on sidebar', 'sidebar-muted-foreground', ['sidebar', 'grain']),
  T('subtle text (labels, placeholders) on window', 'subtle-foreground', ['background']),
  T('subtle text on card', 'subtle-foreground', ['card']),
  // Ticket 1899: the third ink on every other fill it sits on (selected rows and bubbles lift it to the second ink, styles.css).
  T('subtle text in the message box', 'subtle-foreground', ['composer']),
  T('subtle text on a hovered card', 'subtle-foreground', ['card', 'overlay-hover']),
  T('subtle text on a hovered menu row', 'subtle-foreground', menuHover),
  T('subtle text on a key cap in a menu', 'subtle-foreground', [...pop, 'muted']),
  T('third ink on a selected fill (lifted to the second)', 'muted-foreground', menuRow),
  T('third ink on a chip in the bubble (lifted to the second)', 'muted-foreground', ['message', 'muted']),
  T('file tree: ignored entry on hovered row', 'subtle-foreground', ['background', 'overlay-hover']),
  S('user bubble vs window (IDX-1155: a bubble must stand off the page)', ['background', 'message'], ['background'], { min: 1.2 }),
  // Design v5: the mock's raised step measures 1.074 on the sheet.
  S('card vs window', ['card'], ['background'], { min: 1.06 }),
  S('popover vs window', pop, ['background']),
  S('hover fill vs window', ['background', 'overlay-hover'], ['background'], { min: 1.1 }),
  S('hover fill vs card', ['card', 'overlay-hover'], ['card'], { min: 1.1 }),
  S('selected fill vs hover fill on window', ['background', 'overlay-selected'], ['background', 'overlay-hover'], { min: 1.06 }),
  S('selected fill vs hover fill on card', ['card', 'overlay-selected'], ['card', 'overlay-hover'], { min: 1.06 }),
  S('pressed fill vs hover fill on window', ['background', 'overlay-pressed'], ['background', 'overlay-hover'], { min: 1.04 }),
  // IDX-1183 (R2A2, R2-19): a sidebar row at rest, hovered and selected are three clearly different steps (measured in the real window: dark 1.10 / 1.28, light 1.12 / 1.27).
  S('sidebar row hover vs the sidebar', ['sidebar', 'overlay-hover'], ['sidebar'], { min: 1.08 }),
  S('sidebar row selected vs the sidebar', ['sidebar', 'overlay-selected'], ['sidebar'], { min: 1.2 }),
  S('sidebar row selected vs hovered', ['sidebar', 'overlay-selected'], ['sidebar', 'overlay-hover'], { min: 1.08 }),
  S('border vs window', ['background', 'border'], ['background'], { min: 1.2 }),
  S('border vs card', ['card', 'border'], ['card'], { min: 1.2 }),
  S('border vs popover (a light popover is told from a card by its border and the menu shadow)', [...pop, 'border'], pop, { min: 1.2 }),
  S('input border vs window', ['background', 'input'], ['background'], { min: 1.35 }),
  // IDX-588 (WCAG 1.4.11): the edge of a text field is its only visible cue, so it carries 3:1 wherever a field sits.
  T('text field border on window', 'field-border', ['background'], 'ui'),
  T('text field border on card', 'field-border', ['card'], 'ui'),
  T('text field border on sidebar', 'field-border', ['sidebar', 'grain'], 'ui'),
  T('text field border on popover', 'field-border', pop, 'ui'),
  T('hovered text field edge on window', 'field-border-hover', ['background'], 'ui'),
  // Sidebar
  S('sidebar vs window', ['sidebar', 'grain'], ['background'], { themes: ['light'] }),
  // Design v5 warm greys (the owner's references): the dark desk and sheet step 1.077, as drawn.
  S('sidebar vs window (dark)', ['sidebar', 'grain'], ['background'], { themes: ['dark'], min: 1.07 }),
  T('sidebar title', 'sidebar-foreground', ['sidebar', 'grain']),
    T('sidebar meta', 'sidebar-muted-foreground', ['sidebar', 'grain']),
  T('sidebar meta on selected row', 'sidebar-muted-foreground', ['sidebar', 'grain', 'sidebar-row-active']),
  T('sidebar meta on hovered row', 'sidebar-muted-foreground', ['sidebar', 'grain', 'sidebar-row-hover']),
  T('sidebar title on selected row', 'sidebar-foreground', ['sidebar', 'grain', 'sidebar-row-active']),
    T('group header', 'sidebar-subtle-foreground', ['sidebar', 'grain']),
  T('sidebar section header', 'sidebar-header-foreground', ['sidebar', 'grain']),
  T('sidebar subtle on selected row', 'sidebar-subtle-foreground', ['sidebar', 'grain', 'sidebar-row-active']),
  T('sidebar subtle on hovered row', 'sidebar-subtle-foreground', ['sidebar', 'grain', 'sidebar-row-hover']),
  S('sidebar row hover vs sidebar', ['sidebar', 'grain', 'sidebar-row-hover'], ['sidebar', 'grain'], { min: 1.06 }),
  S('sidebar row selected vs sidebar', ['sidebar', 'grain', 'sidebar-row-active'], ['sidebar', 'grain']),
  S('sidebar row selected vs hover', ['sidebar', 'grain', 'sidebar-row-active'], ['sidebar', 'grain', 'sidebar-row-hover'], { min: 1.04 }),
  // IDX-424 layers without hue: the one folder colour reads as an icon (3:1) on every row state; the chat guide is a visible hairline;
  // the selected row and the tab in front are clearly raised; a project name (strong) on the selected row.
  T('folder icon on sidebar', 'project-icon', ['sidebar', 'grain'], 'ui'),
  T('folder icon on selected row', 'project-icon', ['sidebar', 'grain', 'sidebar-row-active'], 'ui'),
  T('folder icon on hovered row', 'project-icon', ['sidebar', 'grain', 'sidebar-row-hover'], 'ui'),
  T('folder icon on window (tabs)', 'project-icon', ['background'], 'ui'),
  T('folder icon on the tab in front', 'project-icon', ['background', 'tab-active'], 'ui'),
  S('chat guide hairline vs sidebar', ['sidebar', 'grain', 'sidebar-guide'], ['sidebar', 'grain'], { min: 1.2 }),
  S('sidebar row hover vs sidebar (IDX-424: visible)', ['sidebar', 'grain', 'sidebar-row-hover'], ['sidebar', 'grain'], { min: 1.08 }),
  S('sidebar row selected vs sidebar (IDX-424: raised)', ['sidebar', 'grain', 'sidebar-row-active'], ['sidebar', 'grain'], { min: 1.15 }),
  S('tab in front vs window', ['background', 'tab-active'], ['background'], { min: 1.08 }),
  S('tab in front vs hovered tab', ['background', 'tab-active'], ['background', 'hover'], { min: 1.03 }),
  T('tab in front text', 'foreground-strong', ['background', 'tab-active']),
  T('project name on selected row', 'foreground-strong', ['sidebar', 'grain', 'sidebar-row-active']),
  T('project name on sidebar', 'foreground-strong', ['sidebar', 'grain']),
  // Status dots (non-text: 3:1 against the sidebar and the selected row)
  // Idle was .66 in light (2.63:1 on the sidebar, under 3:1): .58 clears 3:1 with the full UI minimum.
  T('status-idle dot on sidebar', 'status-idle', ['sidebar', 'grain'], 'ui'),
  T('status-idle dot on selected row', 'status-idle', ['sidebar', 'grain', 'sidebar-row-active'], 'ui'),
  T('status-idle dot on window', 'status-idle', ['background'], 'ui'),
  // IDX-636 / IDX-1170: the glyph and rail colours (3:1) and their words (4.5:1) on the sidebar, the selected row and the window.
  ...(['danger', 'attn', 'ok'] as const).flatMap((s) => [
    T(`${s} glyph on sidebar`, s, ['sidebar', 'grain'], 'ui'),
    T(`${s} glyph on selected row`, s, ['sidebar', 'grain', 'sidebar-row-active'], 'ui'),
    T(`${s} glyph on window`, s, ['background'], 'ui'),
    T(`${s} glyph on card`, s, ['card'], 'ui'),
    T(`${s}-text words on sidebar`, `${s}-text`, ['sidebar', 'grain']),
    T(`${s}-text words on selected row`, `${s}-text`, ['sidebar', 'grain', 'sidebar-row-active']),
    T(`${s}-text words on window`, `${s}-text`, ['background']),
    T(`${s}-text words on card`, `${s}-text`, ['card']),
    T(`${s}-text words on popover`, `${s}-text`, pop),
    T(`${s}-text words on its own surface`, `${s}-text`, ['background', `${s}-surface`]),
    T(`${s}-text words on its own surface over the sidebar`, `${s}-text`, ['sidebar', 'grain', `${s}-surface`]),
    T(`${s}-text words on its own surface over a card`, `${s}-text`, ['card', `${s}-surface`]),
  ]),
  // Accent, focus, destructive
  // IDX-1259: the one accent (steel blue). The primary action, the selected sidebar row, the active tab.
  T('text on the primary action (accent-solid)', 'accent-on', ['accent-solid']),
  T('text on the pressed primary action and the hold-to-allow fill (accent-strong)', 'accent-on', ['accent-strong']),
  S('hold-to-allow fill vs the button', ['accent-strong'], ['accent-solid'], { min: 1.3 }),
  // IDX-1259 r2: the dark fill is a mid steel blue so near-white text clears 4.5:1 on it; its words or glyph identify the button (WCAG 1.4.11
  // asks 3:1 of the fill only when the fill alone carries it), so the fill is held to a clear step (2:1) against what it sits on.
  S('primary action fill vs window', ['accent-solid'], ['background'], { min: 2 }),
  S('primary action fill vs card', ['accent-solid'], ['card'], { min: 2 }),
  S('primary action fill vs popover', ['accent-solid'], pop, { min: 2 }),
  T('accent text on window', 'accent-text', ['background']),
  T('accent text on card', 'accent-text', ['card']),
  T('accent text on sidebar', 'accent-text', ['sidebar', 'grain']),
  T('accent text on the selected sidebar row', 'accent-text', ['sidebar', 'grain', 'accent-surface']),
  T('row title on the selected sidebar row', 'foreground-strong', ['sidebar', 'grain', 'accent-surface']),
  T('sidebar title on the selected sidebar row', 'sidebar-foreground', ['sidebar', 'grain', 'accent-surface']),
  T('sidebar meta on the selected sidebar row', 'sidebar-muted-foreground', ['sidebar', 'grain', 'accent-surface']),
  T('sidebar subtle on the selected sidebar row', 'sidebar-subtle-foreground', ['sidebar', 'grain', 'accent-surface']),
  T('folder icon on the selected sidebar row', 'project-icon', ['sidebar', 'grain', 'accent-surface'], 'ui'),
  T('status-idle dot on the selected sidebar row', 'status-idle', ['sidebar', 'grain', 'accent-surface'], 'ui'),
  T('attn glyph on the selected sidebar row', 'attn', ['sidebar', 'grain', 'accent-surface'], 'ui'),
  T('danger glyph on the selected sidebar row', 'danger', ['sidebar', 'grain', 'accent-surface'], 'ui'),
  T('focus ring on the selected sidebar row', 'focus', ['sidebar', 'grain', 'accent-surface'], 'ui'),
  S('selected sidebar row (accent-surface) vs the sidebar', ['sidebar', 'grain', 'accent-surface'], ['sidebar', 'grain'], { min: 1.15 }),
  S('selected sidebar row vs a hovered row', ['sidebar', 'grain', 'accent-surface'], ['sidebar', 'grain', 'overlay-hover'], { min: 1.04 }),
  T('active tab underline (focus blue) on window', 'focus', ['background'], 'ui'),
  T('active tab underline on its selected fill', 'focus', ['background', 'overlay-selected'], 'ui'),
  T('active tab underline on a panel', 'focus', ['sidebar', 'grain'], 'ui'),
  T('text on primary button', 'primary-foreground', ['primary']),
  T('text on hovered primary', 'primary-foreground', ['primary-hover']),
  T('text on pressed primary', 'primary-foreground', ['primary-pressed']),
  T('text on destructive button (solid red)', 'on-danger', ['danger-solid']),
  T('send button vs window', 'primary', ['background'], 'ui'),
  T('send button vs composer', 'primary', ['background', ['card', 'glass']], 'ui'),
  T('focus ring on window', 'focus', ['background'], 'ui'),
  T('focus ring on card', 'focus', ['card'], 'ui'),
  T('focus ring on sidebar', 'focus', ['sidebar', 'grain'], 'ui'),
  T('focus ring on popover', 'focus', pop, 'ui'),
  T('focus ring on the highlighted menu row', 'focus', menuRow, 'ui'),
  // IDX-588: Button's ring was `ring-ring/70` (2.6:1 light, under 3:1 on the sidebar). It is the full ring now, on every surface a button sits on.
  T('button focus ring (full strength) on the tab in front', 'ring', ['background', 'tab-active'], 'ui'),
  T('button focus ring (full strength) on danger surface', 'focus', ['background', 'danger-surface'], 'ui'),
  T('button focus ring (full strength) on attn surface', 'focus', ['background', 'attn-surface'], 'ui'),
  T('button focus ring (full strength) on selected sidebar row', 'ring', ['sidebar', 'grain', 'sidebar-row-active'], 'ui'),
  // A primary button's ring sits one gap outside its fill (ring-offset), so the fill never has to carry it.
  T('primary button focus ring on window (offset clear of the fill)', 'ring', ['background'], 'ui'),
  T('phone web `success` text on a card (styles.css, ResultDetail.tsx)', 'success', ['card']),
  T('tooltip text', 'background', ['foreground']),
  // Menus, palette, kbd
  T('menu item', 'foreground', pop),
  T('menu item highlighted', 'foreground', menuRow),
  T('menu description', 'muted-foreground', pop),
  // Design v4: a highlighted or selected row lifts its secondary ink (styles.css redefines --idx-muted-foreground / --idx-subtle-foreground to
  // `muted-selected` inside [data-highlighted], [data-selected], [aria-selected]), so the pair measures the ink that row actually paints.
  T('menu description highlighted', 'muted-selected', menuRow),
  T('menu label / palette placeholder', 'subtle-foreground', pop),
  T('menu label on highlighted row', 'muted-selected', menuRow),
  // Design v4: decorative separators (list rows, answer table rows) are visible but quiet on the sheet, the desk and a card.
  S('separator on the sheet', ['background', 'separator'], ['background'], { min: 1.12 }),
  S('separator on a card', ['card', 'separator'], ['card'], { min: 1.12 }),
  T('menu item hovered', 'foreground', menuHover),
  T('menu description hovered', 'muted-foreground', menuHover),
  T('destructive menu item highlighted (Bypass row, Archive, Stop)', 'danger-text', menuRow),
  T('destructive menu item', 'danger-text', pop),
  T('kbd hint', 'muted-foreground', [...pop, 'muted']),
  T('kbd hint on window', 'muted-foreground', ['background', 'muted']),
  S('menu highlight vs popover (the class the row paints: bg-tab-active)', menuRow, pop, { min: 1.1 }),
  S('menu hover vs popover', menuHover, pop, { min: 1.1 }),
  S('segmented / sort pressed (aria-pressed:bg-tab-active) vs popover', menuRow, pop, { min: 1.1 }),
  S('segmented tab selected vs track', ['card', ['input', 40], 'overlay-selected'], ['card', ['input', 40]], { min: 1.1 }),
  T('segmented tab selected outline on the track', 'muted-foreground', ['card', ['input', 40]], 'ui'),
  S('switch on fill vs the card (off track is the card, outlined)', ['primary'], ['card'], { min: 3 }),
  T('switch off outline on card', 'field-border', ['card'], 'ui'),
  T('switch on label on the on fill', 'primary-foreground', ['primary']),
  S('palette vs dimmed window', ['background', 'backdrop', ['popover', 'glass']], ['background', 'backdrop'], { min: 1.14 }),
  { name: 'glass seam: popover over a code well vs over the window', kind: 'step', fg: ['well', ['popover', 'glass']], bg: ['background', ['popover', 'glass']], max: 1.05 },
  { name: 'glass seam: composer over a code well vs over the window', kind: 'step', fg: ['well', ['card', 'glass']], bg: ['background', ['card', 'glass']], max: 1.05 },
  T('muted text on palette over a code well', 'muted-foreground', ['well', ['popover', 'glass']]),
  S('kbd chip vs popover', [...pop, 'muted'], pop, { min: 1.06 }),
  // Permission card (amber tint, not gold)
  T('permission title', 'attn-text', ['background', 'attn-surface']),
  T('permission description', 'muted-foreground', ['background', 'attn-surface']),
  T('permission body', 'foreground', ['background', 'attn-surface']),
  S('permission card vs window', ['background', 'attn-surface'], ['background'], { min: 1.06 }),
  S('permission border vs window', ['background', 'attn-border'], ['background'], { min: 1.5 }),
  T('badge attn', 'attn-text', ['sidebar', 'grain', 'attn-surface']),
  T('badge danger', 'danger-text', ['background', 'danger-surface']),
  T('badge ok', 'ok-text', ['background', 'ok-surface']),
  // Ticket 1783: the Files tree's git colours are row text on the window, also when the row is selected.
  ...(['git-modified', 'git-added', 'git-untracked', 'git-deleted', 'git-renamed', 'git-conflict'] as const)
    .flatMap((r) => [T(`${r} on window`, r, ['background']), T(`${r} on a selected row`, r, ['background', 'overlay-selected'])]),
  // Code wells, syntax, diff
  // Ticket 1899: the well is a raised fill on the page in both themes; on a card or a menu (about the same fill) its hairline carries the edge.
  S('code well vs window', ['well'], ['background']),
  S('code well hairline vs window', ['background', 'well-border'], ['background'], { themes: ['light'], min: 1.15 }),
  S('code well hairline vs card', ['card', 'well-border'], ['card'], { min: 1.15 }),
  S('code well hairline vs popover', [...pop, 'well-border'], pop, { min: 1.15 }),
  S('code well vs permission card', ['well'], ['background', 'attn-surface'], { themes: ['light'], min: 1.08 }),
  T('code text', 'well-foreground', ['well']),
  T('code muted (line numbers, lang)', 'well-muted', ['well']),
  T('code block header (lang, copy glyph) on its strip', 'well-muted', ['well', 'well-raised']),
  T('code block copy glyph, hovered', 'well-foreground', ['well', 'well-border'], 'ui'),
  ...(['syntax-keyword', 'syntax-string', 'syntax-comment', 'syntax-function', 'syntax-constant', 'syntax-parameter', 'syntax-punctuation'] as const)
    .map((s) => T(`${s} on well`, s, ['well'])),
  T('diff added text', 'well-foreground', ['well', 'diff-add-surface']),
  T('diff removed text', 'well-foreground', ['well', 'diff-del-surface']),
  T('diff line no. on added', 'well-muted', ['well', 'diff-add-surface'], 'secondary'),
  T('diff line no. on removed', 'well-muted', ['well', 'diff-del-surface'], 'secondary'),
  // IDX-588: a deleted-line count reads as "removed", not as "failed": the diff-del hue (not error-foreground) on every surface it sits on.
  T('diff removed count on window', 'diff-del', ['background']),
  T('diff removed count on card', 'diff-del', ['card']),
  T('diff removed count on well', 'diff-del', ['well']),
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

/**
 * Pairs the interface paints TODAY that fail their minimum (found by the IDX-1170 audit, measured on the live new look). They are not in
 * `PAIRS` (that list is blocking and must be all green), they are listed here with the lane that removes them, and a test requires each to
 * STILL fail: when a lane fixes one it deletes the entry (and may move it into `PAIRS`). A new failing pair must never be added here.
 */
export interface DebtPair extends Pair { owner: 'S' | 'M' | 'Y'; fix: string }
/** Ticket 1172 (lane S) fixed the last two pairs it owned (`text-success` on the window, native `c.error` text); none is open. */
export const DEBT_PAIRS: readonly DebtPair[] = [];

export interface Measured { pair: Pair; theme: ThemeName; ratio: number; min: number; ok: boolean; fg: Rgba; bg: Rgba }

export function measure(t: ThemeName, pairs: readonly Pair[] = PAIRS, p: Palette = CURRENT): Measured[] {
  return pairs.filter((p) => !p.themes || p.themes.includes(t)).map((pair) => {
    const fg = paint(t, pair.fg, p);
    const bg = paint(t, pair.bg, p);
    const ratio = contrast(fg, bg);
    const min = pair.max !== undefined ? 1 : pair.min ?? MIN[pair.kind];
    const ok = pair.max !== undefined ? ratio < pair.max : ratio >= min;
    return { pair, theme: t, ratio, min, ok, fg, bg };
  });
}
