import { useEffect, useState } from 'react';
import { AccessibilityInfo, Easing, Platform, useColorScheme, type TextStyle } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_GRID, ios, movement, radius, resolveToken, size, withAlpha, type ColorRole, type Rgba, type ThemeName } from '@idx/tokens';

/**
 * IDX-674: the one place the native app turns IDX design tokens (`@idx/tokens`) into what React Native paints: OKLCH colours
 * become `rgba()` strings, CSS px become points. Components read `useTheme()`, `SPACE`, `TYPE` and `RADIUS` and never spell a
 * colour or a size. Two looks only, Light and Dark, from the shared tokens. System default follows the iPhone live. Amber only for Needs you, red only for errors, no purple
 * (tested). Round 2 (4 Nov): the action colour is the Mac's ink again (graphite in light, warm off-white in dark), so the iPhone, the
 * phone web app and the Mac share one look. IDX-743's steel blue stays only for links (`link`). Amber is never a fill under text
 * except the count badge, which carries dark ink (`on-attn`); a serious request is red (`danger`), not amber.
 */
export const ROLES = [
  'background', 'foreground', 'foreground-strong', 'card', 'popover', 'muted', 'muted-foreground', 'subtle-foreground', 'border', 'input', 'field-border',
  'primary', 'primary-foreground', 'secondary', 'hover', 'message', 'ring',
  'attn', 'attn-text', 'attn-surface', 'attn-border',
  'danger', 'danger-text', 'danger-surface', 'danger-solid', 'on-danger', 'ok', 'ok-text', 'ok-surface', 'well', 'well-foreground', 'well-muted', 'well-border',
] as const satisfies readonly ColorRole[];
export type Role = (typeof ROLES)[number];
/** Token roles plus the phone's derived ones: `accent` (buttons, links, selection), `on-accent` (text on it), `accent-tint` (tinted fills), `separator` (list lines). */
export type Derived = 'accent' | 'on-accent' | 'accent-tint' | 'separator' | 'scrim' | 'diff-add' | 'diff-del' | 'link' | 'on-attn' | 'attn-fill' | 'raised'
  /** Phone v2 (MOBILE-V2-SPEC 1): secondary and tertiary ink, the bubble, the hairline, the pressed overlay. */
  | 'ink-2' | 'ink-3' | 'bubble' | 'hairline' | 'pressed' | 'fill'
  /** Layered surfaces: `lift` is the composer, sheets, toasts and floating buttons; `rim` the one edge of a lifted thing; `highlight` its 1 pt top light. */
  | 'lift' | 'rim' | 'highlight';
export type Palette = Readonly<Record<Role | Derived, string>>;

const BYTE = 255;
export const toRgbaString = (c: Rgba): string => {
  const ch = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * BYTE);
  return `rgba(${ch(c.r)}, ${ch(c.g)}, ${ch(c.b)}, ${Number(c.a.toFixed(3))})`;
};

/**
 * The accent per theme: the Mac's ink button (`primary`) and its text. Links use `focus-text` (IDX-1194, folded in by IDX-1259),
 * the readable text step of the steel blue, not the ring token `focus`.
 */
export const ACCENT: Readonly<Record<ThemeName, { fill: ColorRole; text: ColorRole; link: ColorRole }>> = {
  // IDX-1256 (after IDX-1259): the one accent is the steel blue, as on the Mac: Send, Allow, the selected item and focus. Nothing else.
  light: { fill: 'accent-solid', text: 'accent-on', link: 'focus-text' },
  // IDX-1113 look pass: in dark the main action is the warm ink pill with dark text (as in the phone drawing); blue is only the running spinner and links.
  dark: { fill: 'primary', text: 'primary-foreground', link: 'focus-text' },
};

/**
 * Ticket 2045: every surface and every ink is a token of `@idx/tokens`, in dark and in light, so the iPhone and the Mac are one product and move together.
 * The page is `background`, a card `card`, everything lifted (the message box, sheets, menus, toasts, the dock's buttons) `popover`, your bubble `message`.
 * One ink for titles and text, one step under it, and the quiet one: the drawing has no fourth. A well is the Mac's desk (`sidebar`), one step under the
 * page: it is the one token that reads as recessed on the page, on a card and on a sheet alike, in both themes.
 */
const SURFACES = {
  background: 'background', card: 'card', raised: 'card', popover: 'popover', lift: 'popover', message: 'message', bubble: 'message', well: 'sidebar',
  foreground: 'foreground', 'foreground-strong': 'foreground', 'ink-2': 'muted-foreground', 'ink-3': 'subtle-foreground',
  separator: 'separator', hairline: 'separator', rim: 'separator', pressed: 'overlay-pressed',
} as const satisfies Partial<Record<Role | Derived, ColorRole>>;
/** The neutral fill of quiet buttons, chips, groups and tracks: it reads on the page and on a card alike. */
const FILL: Readonly<Record<ThemeName, ColorRole>> = { dark: 'overlay-pressed', light: 'overlay-hover' };
/** The 1 pt light on the top edge of a lifted thing. */
const HIGHLIGHT = { dark: { r: 1, g: 1, b: 1, a: 0.045 }, light: { r: 1, g: 1, b: 1, a: 0.9 } } as const;

const build = (name: ThemeName): Palette => {
  const tok = (r: ColorRole): string => toRgbaString(resolveToken(name, r));
  const roles = Object.fromEntries(ROLES.map((r) => [r, tok(r)])) as Record<Role, string>;
  const surfaces = Object.fromEntries(Object.entries(SURFACES).map(([k, r]) => [k, tok(r)])) as Record<keyof typeof SURFACES, string>;
  const accent = resolveToken(name, ACCENT[name].fill);
  const fill = tok(FILL[name]);
  return {
    ...roles,
    ...surfaces,
    accent: toRgbaString(accent),
    'on-accent': tok(ACCENT[name].text),
    'accent-tint': toRgbaString(withAlpha(accent, ios.tintAlpha)),
    // Black at alpha. Dark mode must dim, so this is not the text colour (near-white in dark).
    scrim: toRgbaString({ r: 0, g: 0, b: 0, a: name === 'dark' ? PHONE_CHAT_V2.scrimDark : PHONE_CHAT_V2.scrimLight }),
    'diff-add': toRgbaString(withAlpha(resolveToken(name, 'ok'), ios.tintAlpha)),
    'diff-del': toRgbaString(withAlpha(resolveToken(name, 'danger'), ios.tintAlpha)),
    link: tok(ACCENT[name].link),
    // Dark ink on the amber count badge in both themes (white on amber was 1.9:1).
    'on-attn': toRgbaString(resolveToken('dark', 'primary-foreground')),
    // The amber a badge is filled with: the light amber in both themes (the light theme's deeper amber gave dark ink only 4.4:1).
    'attn-fill': toRgbaString(resolveToken('dark', 'attn')),
    highlight: toRgbaString(HIGHLIGHT[name]),
    fill,
    // The older names for the same things.
    muted: fill,
    'muted-foreground': surfaces['ink-2'],
    'subtle-foreground': surfaces['ink-3'],
    // A well is recessed with no outline: its border is clear.
    'well-border': toRgbaString(withAlpha(resolveToken(name, SURFACES.well), 0)),
  };
};
export const PALETTES: Readonly<Record<ThemeName, Palette>> = { light: build('light'), dark: build('dark') };

/** CSS px from a token as points. */
export const pt = (v: string): number => Number.parseFloat(v);
const step = pt(size.spacing);
export const HAIRLINE = pt(size.hairline);

/** Spacing on the 4 pt token step; layout uses the 8 pt multiples (sm, lg, xl, xxl). */
export const SPACE = { xs: step, sm: step * 2, md: step * 3, lg: step * 4, xl: step * 6, xxl: step * 8 } as const;

type Style = keyof typeof ios.text;
const style = (k: Style, weight?: keyof typeof ios.weight): TextStyle => ({
  fontSize: pt(ios.text[k][0]), lineHeight: pt(ios.text[k][1]), ...(weight ? { fontWeight: ios.weight[weight] } : {}),
});
/** Type: the iOS text styles (tokens `ios.text`), SF system font; Dynamic Type scales them up to `MAX_SCALE`. */
export const TYPE = {
  largeTitle: style('largeTitle', 'bold'),
  title: style('title', 'bold'),
  title3: style('title3', 'semibold'),
  headline: style('headline', 'semibold'),
  body: style('body'),
  prose: style('prose'),
  subhead: style('subhead'),
  footnote: style('footnote'),
  caption: style('caption'),
  code: { ...style('code'), fontFamily: Platform.OS === 'ios' ? ios.mono : 'monospace' },
  /** Phone v2 roles (MOBILE-V2-SPEC 1): the nav bar title, section headers, secondary lines, meta, buttons, card titles, reading text. */
  navTitle: style('headline', 'semibold'),
  section: style('subhead', 'semibold'),
  secondary: style('subhead'),
  meta: style('footnote'),
  metaStrong: style('footnote', 'semibold'),
  button: style('body', 'semibold'),
  cardTitle: style('headline', 'semibold'),
  rowTitle: style('headline', 'regular'),
  reading: style('prose'),
  /** IDX-1173: figures that sit in a column or change while you watch (ages, counts, percents, costs, timers) keep a fixed width: add this to their style. */
  num: { fontVariant: ['tabular-nums'] },
} as const satisfies Record<string, TextStyle>;
export const SEMIBOLD: TextStyle = { fontWeight: ios.weight.semibold };
export const MEDIUM: TextStyle = { fontWeight: ios.weight.medium };
/** The one set of movement, shared with the Mac (tokens); `useReduceMotion()` says when nothing may travel. */
export const MOTION = movement;
export const EASE = { arrive: Easing.bezier(...movement.arrive), leave: Easing.bezier(...movement.leave) } as const;
/** How far something arriving travels. */
export const RISE = movement.rise;
export const MAX_SCALE = ios.maxFontScale;
/** Large titles, tab labels, chips and badges: they grow less than body text so the frame around the content holds. */
export const CHROME_SCALE = ios.chromeFontScale;
export const CODE_SCALE = ios.codeFontScale;
/** Hit targets: Apple's 44 pt minimum (11 token steps); big buttons are the iOS large button height. */
export const HIT = step * 11;
export const BIG = pt(ios.button);
/**
 * Phone v2 radii: buttons and controls 12, cards and grouped lists 16, the code well 8, the composer and the bubble 20 (16 + one step), pills round.
 */
export const RADIUS = {
  card: pt(radius.dialog), control: pt(radius.lg), button: pt(radius.lg), bubble: 22, pill: 999, code: pt(radius.md), well: pt(radius.md),
  /** The message box: half its height at rest, less once its text stands over its buttons. A sheet's top corners 28, a card or a group the grid's card radius (ticket 2028). */
  composer: 29, composerOpen: 24, sheet: 28, groupCard: PHONE_GRID.card,
} as const;
const BLACK = toRgbaString({ r: 0, g: 0, b: 0, a: 1 });
/**
 * Long soft drops for lifted things (dark values; `shadowFor` scales them down in light, where a shadow on a pale desk must stay faint).
 * `sheet` = cards and grouped lists; `lift` = the composer, toasts and floating buttons; `float` is the older name for `lift`.
 */
export const SHADOW = {
  sheet: { shadowColor: BLACK, shadowOpacity: 0.45, shadowRadius: step * 3.5, shadowOffset: { width: 0, height: step * 1.5 }, elevation: 3 },
  lift: { shadowColor: BLACK, shadowOpacity: 0.6, shadowRadius: step * 5, shadowOffset: { width: 0, height: step * 2.5 }, elevation: 8 },
  float: { shadowColor: BLACK, shadowOpacity: 0.6, shadowRadius: step * 5, shadowOffset: { width: 0, height: step * 2.5 }, elevation: 8 },
} as const;
export const SHADOW_LIGHT_SCALE = 0.22;
export type ShadowLevel = 'sheet' | 'lift';
/** The shadow for a level in a theme. */
export const shadowFor = (name: ThemeName, level: ShadowLevel) => (name === 'dark' ? SHADOW[level] : { ...SHADOW[level], shadowOpacity: Number((SHADOW[level].shadowOpacity * SHADOW_LIGHT_SCALE).toFixed(3)) });
/** The look of one lifted thing: fill, the single rim, the soft drop. Pair with `TopLight` inside for the 1 pt highlight. */
export const liftStyle = (c: Palette, name: ThemeName, level: ShadowLevel = 'sheet', fill: 'card' | 'lift' = level === 'sheet' ? 'card' : 'lift') => ({
  backgroundColor: fill === 'card' ? c.raised : c.lift, borderColor: c.rim, borderWidth: HAIRLINE, ...shadowFor(name, level),
});

export interface Theme { name: ThemeName; c: Palette }

let reduceMotion = false;
const motionSubs = new Set<(v: boolean) => void>();
let motionWired = false;
function wireMotion(): void {
  if (motionWired) return;
  motionWired = true;
  void AccessibilityInfo.isReduceMotionEnabled?.().then((v) => { reduceMotion = !!v; for (const fn of motionSubs) fn(reduceMotion); }, () => undefined);
  AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v: boolean) => { reduceMotion = v; for (const fn of motionSubs) fn(v); });
}

/** The iPhone's Reduce Motion setting (false until iOS answers). Screens cross-fade instead of sliding when it is on. */
export function useReduceMotion(): boolean {
  const [v, setV] = useState(reduceMotion);
  useEffect(() => {
    wireMotion();
    motionSubs.add(setV);
    setV(reduceMotion);
    return () => { motionSubs.delete(setV); };
  }, []);
  return v;
}
/** For code outside React (animations started in handlers). */
export const reduceMotionNow = (): boolean => reduceMotion;

export type ThemeChoice = 'system' | 'light' | 'dark';
const THEME_KEY = PHONE_REMOTE.v2.settings.themeKey;
let choice: ThemeChoice = 'system';
const choiceSubs = new Set<() => void>();

function isChoice(v: string | null): v is ThemeChoice {
  return v === 'system' || v === 'light' || v === 'dark';
}

/** Read the saved appearance once (System default until the Keychain answers). */
export async function loadThemeChoice(): Promise<void> {
  try {
    const v = await SecureStore.getItemAsync(THEME_KEY);
    if (isChoice(v)) setThemeChoice(v);
  } catch { /* the choice stays System default for this launch */ }
}

export function themeChoice(): ThemeChoice {
  return choice;
}

/** System default follows the iPhone. Light and Dark stay put. Saved on this phone only. */
export function setThemeChoice(next: ThemeChoice): void {
  if (choice === next) return;
  choice = next;
  for (const fn of choiceSubs) fn();
  const write = next === 'system' ? SecureStore.deleteItemAsync(THEME_KEY) : SecureStore.setItemAsync(THEME_KEY, next);
  void write.catch(() => undefined);
}

export function useThemeChoice(): ThemeChoice {
  const [cur, setCur] = useState(choice);
  useEffect(() => {
    const fn = () => setCur(themeChoice());
    choiceSubs.add(fn);
    return () => { choiceSubs.delete(fn); };
  }, []);
  return cur;
}

/** Light or dark: the saved choice, or the iPhone's setting when that choice is System default (dark when unknown). */
export function useTheme(): Theme {
  const picked = useThemeChoice();
  const scheme = useColorScheme();
  const name: ThemeName = picked === 'light' || picked === 'dark' ? picked : scheme === 'light' ? 'light' : 'dark';
  return { name, c: PALETTES[name] };
}
