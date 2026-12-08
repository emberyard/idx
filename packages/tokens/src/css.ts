import { parseColor, rgbaToHex } from './color.ts';
import { phoneCssVars } from './phone.ts';
import { ansiV2, colorsV2, fontV2, LOOK, lookBase, type LookTheme, radiusV2, sizeV2, textV2, themedV2 } from './look.ts';
import {
  ansi, ANSI_NAMES, ansiVar, breakpoints, ios, colors, QR_CODE, TERMINAL_SELECTION, TERMINAL_FIND, terminalFont, COLOR_ROLES, ease, effect, font, layer, motion, radius, shadow, size, text, themed, titles,
  type ThemeName,
} from './tokens.ts';

const decl = (name: string, value: string) => `  --${name}: ${value};`;
const hex = (c: string) => rgbaToHex(parseColor(c));

interface ThemeTables { colors: Record<string, string>; ansi: Record<string, string>; themed: Record<string, string> }

function themeVars(t: ThemeName, tables: ThemeTables = { colors: colors[t], ansi: ansi[t], themed: themed[t] }): string[] {
  return [
    ...COLOR_ROLES.map((r) => decl(`idx-${r}`, tables.colors[r]!)),
    // Hex, not oklch: xterm parses #hex/rgba itself and only falls back to a canvas probe for other syntaxes.
    ...ANSI_NAMES.map((a) => decl(ansiVar(a).slice(2), hex(tables.ansi[a]!))),
    ...Object.entries(shadow[t]).map(([k, v]) => decl(`idx-shadow-${k}`, v)),
    ...Object.entries(tables.themed).map(([k, v]) => decl(`idx-${k}`, v)),
    ...contractAliases(t, tables.colors.well!),
    `  color-scheme: ${t};`,
  ];
}

/** IDX-670: the new look's theme block (Balanced paints as a dark theme for shadows, terminal selection and `color-scheme`). */
const lookVars = (t: LookTheme): string[] => themeVars(lookBase[t], { colors: colorsV2[t], ansi: ansiV2[t], themed: themedV2[t] });

/**
 * Unprefixed variables read by the terminal subsystem (xterm theme) and other
 * cross-package consumers. Declared inside every theme block so they re-resolve
 * per theme scope. `--text-code` is a plain px length (parseFloat-friendly).
 */
function contractAliases(t: ThemeName, well: string = colors[t].well): string[] {
  return [
    decl('code-background', hex(well)),
    decl('code-foreground', hex(colors[t]['well-foreground'])),
    decl('terminal-selection', TERMINAL_SELECTION[t]),
    decl('qr-ink', QR_CODE.ink),
    decl('qr-paper', QR_CODE.paper),
    decl('terminal-find-match', TERMINAL_FIND[t].match),
    decl('terminal-find-active', TERMINAL_FIND[t].active),
    decl('terminal-find-ruler', TERMINAL_FIND[t].ruler),
    decl('error', 'var(--idx-error)'),
    decl('success', 'var(--idx-success)'),
    decl('warning', 'var(--idx-warning)'),
    decl('font-mono', 'var(--idx-font-mono)'),
    decl('text-code', `${terminalFont.size}px`),
    decl('control-radius', 'var(--idx-radius-md)'),
    // Names subsystem E's terminal components use in arbitrary-value classes.
    decl('background', 'var(--idx-background)'),
    decl('foreground', 'var(--idx-foreground)'),
    decl('muted-foreground', 'var(--idx-muted-foreground)'),
    decl('border', 'var(--idx-border)'),
    decl('accent', 'var(--idx-hover)'),
    decl('space-2', 'calc(var(--idx-size-spacing) * 2)'),
    decl('control-height', 'var(--idx-size-control)'),
    decl('control-padding-x', 'calc(var(--idx-size-spacing) * 3)'),
    decl('icon-size', 'var(--idx-size-icon)'),
    decl('disabled-opacity', 'var(--idx-effect-disabled-opacity)'),
    decl('text-xs', 'var(--idx-text-xs)'),
    decl('text-sm', 'var(--idx-text-sm)'),
  ];
}

/**
 * IDX-1173: nothing is drawn under `MIN_DRAWN_PX` at any Display size. The window is zoomed (Compact = 0.9), so a 12 px caption is drawn at 10.8.
 * The app writes the zoom to `--idx-zoom` (display/useDisplaySize.ts); a step that could be drawn under the floor is `max(size, floor / zoom)`,
 * which is the size itself at 1.0 and above, and a larger CSS size at Compact that draws as 12. Steps of 14 and up stay as they are (14 x 0.9 = 12.6).
 */
export const MIN_DRAWN_PX = 12;
const flooredSize = (fs: string): string => (Number.parseFloat(fs) * 0.9 < MIN_DRAWN_PX ? `max(${fs}, var(--idx-floor))` : fs);

function sharedVars(): string[] {
  return [
    decl('idx-zoom', '1'),
    decl('idx-floor', `calc(${MIN_DRAWN_PX}px / var(--idx-zoom))`),
    decl('idx-font-sans', font.sans),
    decl('idx-font-mono', font.mono),
    ...Object.entries(text).flatMap(([k, [fs, lh]]) => [decl(`idx-text-${k}`, flooredSize(fs)), decl(`idx-leading-${k}`, lh)]),
    ...Object.entries(titles).flatMap(([k, t]) => [decl(`idx-title-${k}-size`, `var(--idx-text-${t.text})`), decl(`idx-title-${k}-leading`, `var(--idx-leading-${t.text})`), decl(`idx-title-${k}-weight`, t.weight)]),
    ...Object.entries(radius).map(([k, v]) => decl(`idx-radius-${k}`, v)),
    ...Object.entries(size).map(([k, v]) => decl(`idx-size-${k}`, v)),
    ...Object.entries(motion).map(([k, v]) => decl(`idx-motion-${k}`, v)),
    ...Object.entries(layer).map(([k, v]) => decl(`idx-layer-${k}`, String(v))),
    ...Object.entries(effect).map(([k, v]) => decl(`idx-effect-${k}`, v)),
    // IDX-922: the iPhone app's type scale and big-button height, so the phone web app sets text on the same steps.
    ...Object.entries(ios.text).flatMap(([k, [fs, lh]]) => [decl(`idx-ios-${k}`, fs), decl(`idx-ios-leading-${k}`, lh)]),
    decl('idx-ios-button', ios.button),
    ...phoneCssVars().map(([k, v]) => decl(k, v)),
  ];
}

/** IDX-670: the new look's shared overrides (fonts, the type, size and radius entries that change). */
function lookSharedVars(): string[] {
  return [
    decl('idx-font-sans', fontV2.sans),
    decl('idx-font-mono', fontV2.mono),
    ...Object.entries(textV2).flatMap(([k, v]) => [decl(`idx-text-${k}`, flooredSize(v![0])), decl(`idx-leading-${k}`, v![1])]),
    ...Object.entries(radiusV2).map(([k, v]) => decl(`idx-radius-${k}`, v!)),
    ...Object.entries(sizeV2).map(([k, v]) => decl(`idx-size-${k}`, v!)),
  ];
}

function themeMapping(): string[] {
  return [
    '  --color-*: initial;',
    ...COLOR_ROLES.map((r) => decl(`color-${r}`, `var(--idx-${r})`)),
    decl('font-sans', 'var(--idx-font-sans)'),
    decl('font-mono', 'var(--idx-font-mono)'),
    ...Object.keys(text).flatMap((k) => [
      decl(`text-${k}`, `var(--idx-text-${k})`),
      decl(`text-${k}--line-height`, `var(--idx-leading-${k})`),
    ]),
    ...Object.keys(radius).map((k) => decl(`radius-${k}`, `var(--idx-radius-${k})`)),
    decl('spacing', 'var(--idx-size-spacing)'),
    ...Object.keys(size)
      .filter((k) => k !== 'spacing')
      .map((k) => decl(`spacing-${k}`, `var(--idx-size-${k})`)),
    decl('container-chat', 'var(--idx-size-chat)'),
    decl('container-chat-wide', 'var(--idx-size-chat-wide)'),
    // IDX-1613: the sidebar is a container; below this width its "N open" figures show the bare number.
    decl('container-sidebar-mid', '22rem'), // ticket 1628: below this the Beta mark is its short word and the "open" word drops
    decl('container-sidebar-narrow', '15rem'), // a literal on purpose: a container-query width cannot be a var()
    decl('container-chat-fluid', 'clamp(var(--idx-size-chat), var(--idx-size-chat-share), var(--idx-size-chat-max))'),
    // IDX-1161: Auto is the one measure plus the side gutters, or the whole column when that is narrower.
    decl('container-chat-auto', 'min(100%, calc(var(--chat-measure) + 2 * var(--idx-size-gutter)))'),
    ...Object.keys(shadow.light).map((k) => decl(`shadow-${k}`, `var(--idx-shadow-${k})`)),
    ...Object.entries(ease).map(([k, v]) => decl(`ease-${k}`, v)),
    ...Object.entries(breakpoints).map(([k, v]) => decl(`breakpoint-${k}`, `${v}px`)),
  ];
}

/**
 * IDX-670: the new look, only while the root carries `data-look="v2"` (Settings ▸ Chats ▸ Beta features ▸ New look). Every selector starts at
 * `:root[data-look="v2"]`, so with the switch Off none of these rules match and the page is byte-for-byte the old look.
 * A nested `data-theme` (the Appearance previews) keeps working inside a new-look window.
 */
function lookCss(): string[] {
  const L = `:root[${LOOK.attr}="${LOOK.value}"]`;
  const tone = `[${LOOK.toneAttr}="${LOOK.balanced}"]`;
  return [
    `${L}:not([data-theme]),`,
    `${L}[data-theme="light"],`,
    `${L} [data-theme="light"] {`,
    ...lookVars('light'),
    '}',
    `${L}[data-theme="dark"],`,
    `${L} [data-theme="dark"] {`,
    ...lookVars('dark'),
    '}',
    '@media (prefers-color-scheme: dark) {',
    `  ${L}:not([data-theme]) {`,
    ...lookVars('dark').map((l) => `  ${l}`),
    '  }',
    '}',
    `${L}[data-theme="dark"]${tone},`,
    `${L} [data-theme="dark"]${tone} {`,
    ...lookVars('balanced'),
    '}',
    `${L} {`,
    ...lookSharedVars(),
    '}',
  ];
}

export function toCss(): string {
  return [
    '/* Generated by @idx/tokens (src/css.ts). Do not edit. */',
    ':root,',
    '[data-theme="light"] {',
    ...themeVars('light'),
    '}',
    '[data-theme="dark"] {',
    ...themeVars('dark'),
    '}',
    '@media (prefers-color-scheme: dark) {',
    '  :root:not([data-theme]) {',
    ...themeVars('dark').map((l) => `  ${l}`),
    '  }',
    '}',
    ':root {',
    ...sharedVars(),
    '}',
    ...lookCss(),
    '@theme inline {',
    ...themeMapping(),
    '}',
    '',
  ].join('\n');
}
