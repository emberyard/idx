import { useEffect, useState } from 'react';
import { Platform, useColorScheme, type TextStyle } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { ios, radius, resolveToken, size, withAlpha, type ColorRole, type Rgba, type ThemeName } from '@idx/tokens';

/**
 * IDX-674: the one place the native app turns IDX design tokens (`@idx/tokens`) into what React Native paints: OKLCH colours
 * become `rgba()` strings, CSS px become points. Components read `useTheme()`, `SPACE`, `TYPE` and `RADIUS` and never spell a
 * colour or a size. The same calm palette as the Mac: warm neutrals, amber only for Needs you, red only for errors, no purple
 * (tested). IDX-743: on the phone the action colour is the tokens' steel blue (the `info` hue, iOS's tint convention) instead of
 * the Mac's ink fill, which read as a beige slab in dark mode.
 */
export const ROLES = [
  'background', 'foreground', 'foreground-strong', 'card', 'popover', 'muted', 'muted-foreground', 'subtle-foreground', 'border', 'input', 'field-border',
  'primary', 'primary-foreground', 'secondary', 'hover', 'message', 'ring',
  'attn-needs', 'attn-needs-foreground', 'warning-surface', 'warning-border', 'warning-foreground',
  'error', 'error-foreground', 'error-surface', 'success', 'success-foreground', 'attn-new', 'attn-running', 'well', 'well-foreground', 'well-muted', 'well-border',
  'info', 'info-foreground', 'info-surface',
] as const satisfies readonly ColorRole[];
export type Role = (typeof ROLES)[number];
/** Token roles plus the phone's derived ones: `accent` (buttons, links, selection), `on-accent` (text on it), `accent-tint` (tinted fills), `separator` (list lines). */
export type Derived = 'accent' | 'on-accent' | 'accent-tint' | 'separator' | 'scrim' | 'diff-add' | 'diff-del';
export type Palette = Readonly<Record<Role | Derived, string>>;

const BYTE = 255;
export const toRgbaString = (c: Rgba): string => {
  const ch = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * BYTE);
  return `rgba(${ch(c.r)}, ${ch(c.g)}, ${ch(c.b)}, ${Number(c.a.toFixed(3))})`;
};

/** The accent per theme, from existing token roles: light fills with the deep steel blue (light text), dark with the lighter one (ink text). */
export const ACCENT: Readonly<Record<ThemeName, { fill: ColorRole; text: ColorRole }>> = {
  light: { fill: 'info-foreground', text: 'primary-foreground' },
  dark: { fill: 'info', text: 'primary-foreground' },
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
    'diff-add': toRgbaString(withAlpha(resolveToken(name, 'success'), ios.tintAlpha)),
    'diff-del': toRgbaString(withAlpha(resolveToken(name, 'error'), ios.tintAlpha)),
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
  callout: style('callout'),
  subhead: style('subhead'),
  footnote: style('footnote'),
  caption: style('caption'),
  code: { ...style('code'), fontFamily: Platform.OS === 'ios' ? ios.mono : 'monospace' },
} as const satisfies Record<string, TextStyle>;
export const SEMIBOLD: TextStyle = { fontWeight: ios.weight.semibold };
export const MAX_SCALE = ios.maxFontScale;
/** Hit targets: Apple's 44 pt minimum (11 token steps); big buttons are the iOS large button height. */
export const HIT = step * 11;
export const BIG = pt(ios.button);
export const RADIUS = {
  card: pt(radius.xl), control: pt(radius.lg), button: pt(radius.xl), bubble: pt(radius['2xl']), pill: pt(radius['3xl']), code: pt(radius.code),
} as const;
export const HAIRLINE = pt(size.hairline);

export interface Theme { name: ThemeName; c: Palette }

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
