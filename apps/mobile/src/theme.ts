import { useColorScheme } from 'react-native';
import { radius, resolveToken, size, text, type ColorRole, type Rgba, type ThemeName } from '@idx/tokens';

/**
 * IDX-674: the one place the native app turns IDX design tokens (`@idx/tokens`) into what React Native paints: OKLCH colours
 * become `rgba()` strings, CSS px become points. Components read `useTheme()`, `SPACE`, `TYPE` and `RADIUS` and never spell a
 * colour or a size. The same calm palette as the Mac: ink primary buttons, warm neutrals, amber only for Needs you, red only
 * for errors, no purple (tested).
 */
export const ROLES = [
  'background', 'foreground', 'foreground-strong', 'card', 'muted', 'muted-foreground', 'subtle-foreground', 'border', 'input', 'field-border',
  'primary', 'primary-foreground', 'secondary', 'hover', 'message', 'ring',
  'attn-needs', 'attn-needs-foreground', 'warning-surface', 'warning-border', 'warning-foreground',
  'error', 'error-foreground', 'error-surface', 'success', 'attn-new', 'attn-running', 'well', 'well-foreground',
] as const satisfies readonly ColorRole[];
export type Role = (typeof ROLES)[number];
export type Palette = Readonly<Record<Role, string>>;

const BYTE = 255;
export const toRgbaString = (c: Rgba): string => {
  const ch = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * BYTE);
  return `rgba(${ch(c.r)}, ${ch(c.g)}, ${ch(c.b)}, ${Number(c.a.toFixed(3))})`;
};

const build = (t: ThemeName): Palette => Object.fromEntries(ROLES.map((r) => [r, toRgbaString(resolveToken(t, r))])) as Record<Role, string>;
export const PALETTES: Readonly<Record<ThemeName, Palette>> = { light: build('light'), dark: build('dark') };

/** CSS px from a token as points. */
export const pt = (v: string): number => Number.parseFloat(v);
const step = pt(size.spacing);

/** Spacing in token steps (4 pt each). */
export const SPACE = { xs: step, sm: step * 2, md: step * 3, lg: step * 4, xl: step * 6 } as const;
/** Type: size and line height from the token scale. */
export const TYPE = {
  small: { fontSize: pt(text.sm[0]), lineHeight: pt(text.sm[1]) },
  body: { fontSize: pt(text.base[0]), lineHeight: pt(text.base[1]) },
  title: { fontSize: pt(text.lg[0]), lineHeight: pt(text.lg[1]) },
  large: { fontSize: pt(text.xl[0]), lineHeight: pt(text.xl[1]) },
  code: { fontSize: pt(text.code[0]), lineHeight: pt(text.code[1]) },
} as const;
/** Hit targets: Apple's 44 pt minimum (11 token steps). */
export const HIT = step * 11;
export const RADIUS = { card: pt(radius.xl), control: pt(radius.control), pill: pt(radius['3xl']) } as const;
export const HAIRLINE = pt(size.hairline);

export interface Theme { name: ThemeName; c: Palette }
/** Light or dark follows the iPhone's setting (dark when unknown: Rahul mostly uses dark). */
export function useTheme(): Theme {
  const name: ThemeName = useColorScheme() === 'light' ? 'light' : 'dark';
  return { name, c: PALETTES[name] };
}
