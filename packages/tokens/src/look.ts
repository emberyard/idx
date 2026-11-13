import { parseColor, rgbaToHex } from './color.ts';
import type { Palette } from './contrast.ts';
import { ansi, type AnsiName, applyAliases, type ColorRole, colors, font, radius, size, text, themed, type ThemeName } from './tokens.ts';

/**
 * IDX-670 "New look" (B revised): the tokens a window uses while Settings ▸ Labs ▸ New look is on. They sit ALONGSIDE the current
 * tokens (`colors`, `text`, `size`, `radius`), which stay the look of every window while the switch is Off. The renderer sets
 * `data-look="v2"` on the root; `css.ts` re-declares the same `--idx-*` names under that attribute, so every component picks the
 * new values without a code change, and later phases (P-A sidebar, P-B approval and composer) switch whole components by the flag.
 * Retiring the old look later = deleting the old tables, not renaming every component.
 *
 * Colour (lab-v2, 31 Oct 2026): today's palette, with two changes and one new theme:
 *  - working is blue at hue 230 (peers converge on blue = working, amber = needs you; the old teal 205 sat next to the syntax keyword colour);
 *  - hairlines are 8% ink (T3 / Orca use 7-8%); light gets a translucent hairline instead of an opaque grey line;
 *  - Balanced: a third theme between Light and Dark (a mid warm charcoal, the lab's default), built on the dark roles.
 * Type: Inter 4.1 and JetBrains Mono 2.304, bundled with the app (SIL OFL 1.1), never loaded from the network.
 */

export const LOOK = {
  /** The root attribute and its value while the new look is on. */
  attr: 'data-look', value: 'v2',
  /** The root attribute that picks the Balanced theme (on top of `data-theme="dark"`). */
  toneAttr: 'data-tone', balanced: 'balanced',
} as const;

export type LookTheme = 'light' | 'dark' | 'balanced';
export const LOOK_THEMES: readonly LookTheme[] = ['light', 'dark', 'balanced'];
/** Balanced is a dark theme for everything that only knows light and dark (`dark:` variants, xterm, the native window). */
export const lookBase: Record<LookTheme, ThemeName> = { light: 'light', dark: 'dark', balanced: 'dark' };

const oklch = (l: number, c: number, h: number, a?: number) => `oklch(${l} ${c} ${h}${a === undefined ? '' : ` / ${a}`})`;
const NH = 85;
const n = (l: number, c = 0.005, a?: number) => oklch(l, c, NH, a);

/**
 * General hairline ink, percent alpha (`border` only). 12% on the dark themes (IDX-1170: 8% measured 1.21:1 on the window and vanished on
 * cards; 12% is 1.38 on the window and 1.41 on a card). Light needs 10% (the lab's light value): at 8% even near-black ink on the ivory page
 * measures 1.19:1, under the 1.2 the contrast engine asks of a border.
 * The sidebar edge is not this wash. It is the opaque `sidebar-border` (IDX-1191 round 3: a 1 px line at the reference lightness).
 */
export const HAIRLINE_PCT = { dark: 12, light: 10 } as const;

const hairDark = n(0.95, 0.01, HAIRLINE_PCT.dark / 100);
const hairLight = n(0.27, 0.02, HAIRLINE_PCT.light / 100);

const lightV2: Record<ColorRole, string> = applyAliases({
  ...colors.light,
  border: hairLight,
});

const darkV2: Record<ColorRole, string> = applyAliases({
  ...colors.dark,
  border: hairDark,
});

/**
 * Balanced: the dark relation, derived (no Balanced capture). Window .30, sidebar one .026 step lighter, then composer, card and popover
 * each a visible step. The sidebar hairline is opaque near .40 (about 1.35:1 on the sidebar, the measured dark line's contrast).
 * Ladder: well < background < sidebar < message < card < popover. The sidebar is the lighter slab in every theme (IDX-1191).
 */
const balancedV2: Record<ColorRole, string> = applyAliases({
  ...darkV2,
  background: n(0.3, 0.004), sidebar: n(0.326, 0.004), message: n(0.35, 0.007), card: n(0.37, 0.004), popover: n(0.39, 0.005),
  'sidebar-border': n(0.4, 0.005),
  foreground: n(0.945, 0.007), 'foreground-strong': n(0.98, 0.005),
  'muted-foreground': n(0.84, 0.011), 'subtle-foreground': n(0.86, 0.011),
  'sidebar-foreground': n(0.94, 0.007),
  'sidebar-muted-foreground': n(0.84, 0.011), 'sidebar-subtle-foreground': n(0.82, 0.011),
  'project-icon': n(0.76, 0.02),
  well: n(0.235, 0.004),
  'status-idle': n(0.7, 0.01), 'attn-running': n(0.66, 0.01),
  /* .77 keeps the removed-diff count at 4.5:1 on the lifted card (.37). .74 measured 4.22. */
  'danger-text': oklch(0.88, 0.09, 20), 'diff-del': oklch(0.77, 0.15, 18),
  backdrop: n(0.13, 0.005, 0.5),
});

export const colorsV2: Record<LookTheme, Record<ColorRole, string>> = { light: lightV2, dark: darkV2, balanced: balancedV2 };

/** ANSI on the code well: Balanced uses the dark set (its well is a dark charcoal too). */
export const ansiV2: Record<LookTheme, Record<AnsiName, string>> = { light: ansi.light, dark: ansi.dark, balanced: ansi.dark };
export const themedV2: Record<LookTheme, (typeof themed)[ThemeName]> = { light: themed.light, dark: themed.dark, balanced: themed.dark };

/** Native window background per new-look theme (no flash before the renderer paints). */
export const windowBackgroundV2: Record<LookTheme, string> = {
  light: rgbaToHex(parseColor(lightV2.background)),
  dark: rgbaToHex(parseColor(darkV2.background)),
  balanced: rgbaToHex(parseColor(balancedV2.background)),
};

/**
 * Bundled families. The `@font-face` rules live in the renderer (`apps/renderer/src/styles.css`, files in
 * `apps/renderer/src/assets/fonts/`); the names are private ("… Bundled") so a different Inter installed on the Mac is never picked.
 */
export const FONT_FILES = {
  sans: { family: 'Inter Bundled', version: '4.1', files: ['InterVariable.woff2', 'InterVariable-Italic.woff2'], weights: '100 900' },
  mono: { family: 'JetBrains Mono Bundled', version: '2.304', files: ['JetBrainsMono-Variable.woff2', 'JetBrainsMono-Variable-Italic.woff2'], weights: '100 800' },
} as const;

export const fontV2 = {
  sans: `"${FONT_FILES.sans.family}", ${font.sans}`,
  mono: `"${FONT_FILES.mono.family}", ${font.mono}`,
} as const;

/**
 * Type: the new look has no type scale of its own any more (IDX-1173): both looks use `text` in tokens.ts, where conversation text is `read` 15/24
 * (answers, the user bubble and the message box). Kept as an empty table so a look can override a step again.
 */
export const textV2: Partial<Record<keyof typeof text, readonly [string, string]>> = {};

/** Spacing (B revised): the 4 px grid is kept; the sidebar is 248 px. The chat lane and row heights move with their phases (P-A, P-D). */
export const sizeV2: Partial<Record<keyof typeof size, string>> = {
  sidebar: '248px',
};

/** Radius: the new look has no radius of its own any more (IDX-1175): both looks use the one scale in `tokens.ts` `radius`. */
export const radiusV2: Partial<Record<keyof typeof radius, string>> = {};

/**
 * The palette the contrast engine and the tests should measure for a theme of the LIVE look (v2 is on for every desktop window):
 * a new-look theme is measured as its base theme (Balanced as dark). `colors` alone is the old look, which no window paints.
 */
export const lookPalette = (t: LookTheme): Palette => {
  const base = lookBase[t];
  return {
    colors: { light: colors.light, dark: colors.dark, [base]: colorsV2[t] } as Palette['colors'],
    ansi: { light: ansi.light, dark: ansi.dark, [base]: ansiV2[t] } as Palette['ansi'],
  };
};
