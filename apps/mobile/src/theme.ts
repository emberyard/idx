import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, useColorScheme, type TextStyle } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { ios, radius, resolveToken, size, withAlpha, type ColorRole, type Rgba, type ThemeName } from '@idx/tokens';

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
export type Derived = 'accent' | 'on-accent' | 'accent-tint' | 'separator' | 'scrim' | 'diff-add' | 'diff-del' | 'link' | 'on-attn' | 'attn-fill' | 'raised';
export type Palette = Readonly<Record<Role | Derived, string>>;

const BYTE = 255;
export const toRgbaString = (c: Rgba): string => {
  const ch = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * BYTE);
  return `rgba(${ch(c.r)}, ${ch(c.g)}, ${ch(c.b)}, ${Number(c.a.toFixed(3))})`;
};

/** The accent per theme: the Mac's ink button (`primary`) and its text. Links keep a quiet steel blue so they read as links. */
export const ACCENT: Readonly<Record<ThemeName, { fill: ColorRole; text: ColorRole; link: ColorRole }>> = {
  light: { fill: 'primary', text: 'primary-foreground', link: 'focus' },
  dark: { fill: 'primary', text: 'primary-foreground', link: 'focus' },
};

const build = (name: ThemeName): Palette => {
  const roles = Object.fromEntries(ROLES.map((r) => [r, toRgbaString(resolveToken(name, r))])) as Record<Role, string>;
  const fill = resolveToken(name, ACCENT[name].fill);
  const derived: Record<Derived, string> = {
    accent: toRgbaString(fill),
    'on-accent': toRgbaString(resolveToken(name, ACCENT[name].text)),
    'accent-tint': toRgbaString(withAlpha(fill, ios.tintAlpha)),
    separator: toRgbaString(withAlpha(resolveToken(name, 'border'), ios.separatorAlpha)),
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
    raised: toRgbaString(resolveToken(name, 'popover')),
  };
  return { ...roles, ...derived };
};
export const PALETTES: Readonly<Record<ThemeName, Palette>> = { light: build('light'), dark: build('dark') };

/** CSS px from a token as points. */
export const pt = (v: string): number => Number.parseFloat(v);
const step = pt(size.spacing);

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
  /** IDX-1173: figures that sit in a column or change while you watch (ages, counts, percents, costs, timers) keep a fixed width: add this to their style. */
  num: { fontVariant: ['tabular-nums'] },
} as const satisfies Record<string, TextStyle>;
export const REGULAR: TextStyle = { fontWeight: ios.weight.regular };
export const SEMIBOLD: TextStyle = { fontWeight: ios.weight.semibold };
export const MEDIUM: TextStyle = { fontWeight: ios.weight.medium };
/** No paint. The same in light and dark (a field that sits on a surface that already has a fill). */
export const CLEAR = 'transparent';
/** Icon boxes from the shared `size` tokens, in points. */
export const ICON = {
  status: pt(size['icon-status']),
  sm: pt(size['icon-sm']),
  md: pt(size.icon),
  lg: pt(size['icon-lg']),
} as const;
/** Drawn control heights from the shared `size` tokens. A press target is still `HIT` (44). */
export const CONTROL = { sm: pt(size['control-sm']), md: pt(size.control) } as const;
/** Durations (ms) from the tokens; `useReduceMotion()` says when to skip slides. */
export const MOTION = ios.motion;
export const MAX_SCALE = ios.maxFontScale;
/** Large titles, tab labels, chips and badges: they grow less than body text so the frame around the content holds. */
export const CHROME_SCALE = ios.chromeFontScale;
export const CODE_SCALE = ios.codeFontScale;
/** Hit targets: Apple's 44 pt minimum (11 token steps); big buttons are the iOS large button height. */
export const HIT = step * 11;
export const BIG = pt(ios.button);
export const RADIUS = {
  sm: pt(radius.sm), md: pt(radius.md),
  card: pt(radius.xl), control: pt(radius.lg), button: pt(radius.xl), bubble: pt(radius.xl), pill: pt(radius.xl), code: pt(radius.lg),
  full: pt(radius.full),
} as const;
export const HAIRLINE = pt(size.hairline);
/** The 2pt ring (`focus-ring`). A hairline is 1. */
export const FOCUS = pt(size['focus-ring']);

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
