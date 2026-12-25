import { useEffect, useState } from 'react';
import { AccessibilityInfo, Easing, Platform, useColorScheme, type TextStyle } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_GRID, ios, movement, oklchToSrgb, radius, resolveToken, size, srgbToOklch, withAlpha, type ColorRole, type Rgba, type ThemeName } from '@idx/tokens';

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
  /** Layered surfaces (direction B, phone reading): `lift` is the composer, sheets, toasts and floating buttons; `rim` the one edge of a lifted thing; `highlight` its 1 pt top light. */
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
 * Phone v2: every grey is exactly neutral (chroma 0), as measured on the reference desktop app (MEASURED-REFERENCE-2026-11-21: all surfaces and text
 * chroma 0.000). The lightness still comes from the token, so the phone follows the desktop palette when it moves.
 */
const NEUTRAL: ReadonlySet<Role> = new Set<Role>(['background', 'foreground', 'foreground-strong', 'card', 'popover', 'muted', 'muted-foreground', 'subtle-foreground', 'border', 'input', 'field-border', 'secondary', 'hover', 'message', 'well', 'well-foreground', 'well-muted', 'well-border']);
export const greyAt = (l: number, a = 1): Rgba => {
  const [r, g, b] = oklchToSrgb(Math.min(1, Math.max(0, l)), 0, 0);
  return { r, g, b, a };
};
const neutral = (c: Rgba): Rgba => greyAt(srgbToOklch(c).l, c.a);
/** The OKLCH lightness of a token in a theme. */
const tokenL = (theme: ThemeName, role: ColorRole): number => srgbToOklch(resolveToken(theme, role)).l;
/**
 * Text levels between the page and the strongest ink: secondary about 0.72 and tertiary about 0.64 lightness in dark (the reference measures 0.70 and
 * 0.56; tertiary is lifted so ages and meta stay >= 4.5:1 on the raised surface too); light mirrors it.
 */
/** Secondary one clear step under primary (desktop v4: .74 under .955); tertiary still >= 4.5:1 on the composer, the lightest surface it sits on. */
export const INK_LEVEL: Readonly<Record<ThemeName, { ink2: number; ink3: number }>> = { dark: { ink2: tokenL('dark', 'muted-foreground'), ink3: 0.68 }, light: { ink2: 0.45, ink3: 0.48 } };
/**
 * Layered surfaces (direction B, the values in the design notes; the shared tokens have not moved, so chroma stays 0 like the phone today).
 * The page is a darker desk; every lifted thing is a sheet one or two steps above it. Light is paper on a desk with raised pure white.
 * Lightness (OKLCH): desk = `background`, card = `card`/`raised` (grouped lists, the request card), lift = composer, sheets, toasts, jump and New chat buttons.
 */
export const SURFACE_L: Readonly<Record<ThemeName, { desk: number; card: number; lift: number; menu: number; bubble: number; well: number }>> = {
  // The phone's screen is the sheet (desktop direction B's sheet value), not the darker desk: the desk/sheet layering is desktop-only.
  // IDX-1113: the desktop's dark tokens themselves (read from @idx/tokens, never retyped), so the phone's dark moves with the desktop: page = background,
  // grouped lists and request cards = card, composer, sheets and menus = popover, your bubble = message, the code well = well.
  dark: { desk: tokenL('dark', 'background'), card: tokenL('dark', 'card'), lift: tokenL('dark', 'popover'), menu: tokenL('dark', 'popover'), bubble: tokenL('dark', 'message'), well: tokenL('dark', 'well') },
  light: { desk: 0.97, card: 1, lift: 1, menu: 1, bubble: tokenL('light', 'message'), well: 0.925 },
};
/** Edge light: dark uses white at 4.5% (top highlight) and 3.5% (rim); light uses a faint dark rim and a bright top edge. */
const EDGE = {
  dark: { rim: { r: 1, g: 1, b: 1, a: 0.035 }, highlight: { r: 1, g: 1, b: 1, a: 0.045 } },
  light: { rim: { r: 0, g: 0, b: 0, a: 0.07 }, highlight: { r: 1, g: 1, b: 1, a: 0.9 } },
} as const;

const hex = (h: string, a = 1): Rgba => ({ r: parseInt(h.slice(1, 3), 16) / BYTE, g: parseInt(h.slice(3, 5), 16) / BYTE, b: parseInt(h.slice(5, 7), 16) / BYTE, a });
/**
 * IDX-1113 look pass: the phone's dark palette from the owner-approved drawing (design-v5 MOCK-PHONE): a near-black warm page, warm cards, three
 * ink strengths, glass at white 8%, hairlines at white 7%. The desktop's dark tokens are slightly lighter and neutral, so these are the phone's own values
 * (contrast tested in test/contrast.test.ts). Tertiary ink is one step lighter than the drawing (#8a867f, not #7d7972) so it clears 4.5:1 on every surface.
 */
export const DARK_SPEC = {
  page: '#0e0d0c', card: '#1a1918', lift: '#1c1b1a', sheet: '#151413', ink: '#eceae6', ink2: '#a9a59e', ink3: '#8a867f', onInk: '#141312', well: '#0b0a09',
} as const;

const build = (name: ThemeName): Palette => {
  const tok = (r: ColorRole): Rgba => (NEUTRAL.has(r as Role) ? neutral(resolveToken(name, r)) : resolveToken(name, r));
  const roles = Object.fromEntries(ROLES.map((r) => [r, toRgbaString(tok(r))])) as Record<Role, string>;
  const fill = resolveToken(name, ACCENT[name].fill);
  const L = SURFACE_L[name];
  const derived: Record<Derived, string> = {
    accent: toRgbaString(fill),
    'on-accent': toRgbaString(resolveToken(name, ACCENT[name].text)),
    'accent-tint': toRgbaString(withAlpha(fill, ios.tintAlpha)),
    separator: toRgbaString(withAlpha(tok('border'), ios.separatorAlpha)),
    // Black at alpha. Dark mode must dim, so this is not the text colour (near-white in dark).
    scrim: toRgbaString({ r: 0, g: 0, b: 0, a: name === 'dark' ? PHONE_CHAT_V2.scrimDark : PHONE_CHAT_V2.scrimLight }),
    'diff-add': toRgbaString(withAlpha(resolveToken(name, 'ok'), ios.tintAlpha)),
    'diff-del': toRgbaString(withAlpha(resolveToken(name, 'danger'), ios.tintAlpha)),
    link: toRgbaString(resolveToken(name, ACCENT[name].link)),
    // Dark ink on the amber count badge in both themes (white on amber was 1.9:1).
    'on-attn': toRgbaString(resolveToken('dark', 'primary-foreground')),
    // The amber a badge is filled with: the light amber in both themes (the light theme's deeper amber gave dark ink only 4.4:1).
    'attn-fill': toRgbaString(resolveToken('dark', 'attn')),
    // A card one step above `card` (the needs-you card, the Mac card): popover in both themes.
    raised: toRgbaString(greyAt(L.card)),
    lift: toRgbaString(greyAt(L.lift)),
    rim: toRgbaString(EDGE[name].rim),
    highlight: toRgbaString(EDGE[name].highlight),
    'ink-2': toRgbaString(greyAt(INK_LEVEL[name].ink2)),
    'ink-3': toRgbaString(greyAt(INK_LEVEL[name].ink3)),
    bubble: toRgbaString(greyAt(L.bubble)),
    // Hairlines: 10% of the strongest ink over whatever they sit on (the reference measures 7-8% white in dark).
    hairline: toRgbaString(withAlpha(tok('foreground-strong'), name === 'dark' ? 0.09 : 0.1)),
    pressed: toRgbaString(withAlpha(tok('foreground-strong'), 0.08)),
    // The secondary button and quiet chips: a neutral fill that reads on the page and on a raised card alike.
    fill: toRgbaString(withAlpha(tok('foreground-strong'), name === 'dark' ? 0.11 : 0.06)),
  };
  // Phone v2: the old secondary and tertiary text roles ARE the new levels, the old muted fill IS the neutral fill, and a separator IS a hairline, so
  // every screen that still names the old roles already draws the v2 hierarchy.
  // Layered: the page is the desk, a card is one step up, a menu one more, the code well is recessed with no outline (its border is clear).
  const layered = { background: toRgbaString(greyAt(L.desk)), card: derived.raised, popover: toRgbaString(greyAt(L.menu)), message: derived.bubble, well: toRgbaString(greyAt(L.well)), 'well-border': toRgbaString(greyAt(L.well, 0)) };
  const out = { ...roles, ...layered, ...derived, 'muted-foreground': derived['ink-2'], 'subtle-foreground': derived['ink-3'], muted: derived.fill, separator: derived.hairline };
  if (name !== 'dark') return out;
  const D = DARK_SPEC;
  const rgba = (h: string, a = 1) => toRgbaString(hex(h, a));
  const white = (a: number) => toRgbaString({ r: 1, g: 1, b: 1, a });
  return {
    ...out,
    background: rgba(D.page), card: rgba(D.card), raised: rgba(D.card), popover: rgba(D.lift), lift: rgba(D.lift), message: white(0.07), bubble: white(0.07),
    well: rgba(D.well), 'well-border': rgba(D.well, 0), 'well-foreground': rgba(D.ink2), 'well-muted': rgba(D.ink3),
    foreground: rgba(D.ink), 'foreground-strong': rgba(D.ink), 'ink-2': rgba(D.ink2), 'ink-3': rgba(D.ink3), 'muted-foreground': rgba(D.ink2), 'subtle-foreground': rgba(D.ink3),
    fill: white(0.08), muted: white(0.08), pressed: white(0.1), hairline: white(0.07), separator: white(0.07), rim: white(0.07),
    accent: rgba(D.ink), 'on-accent': rgba(D.onInk), primary: rgba(D.ink), 'primary-foreground': rgba(D.onInk),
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
  /** The floating composer pill 28, a sheet's top corners 28, a card or a group the grid's card radius (ticket 2028). */
  composer: 28, sheet: 28, groupCard: PHONE_GRID.card,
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
