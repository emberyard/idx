import { applyAliases, type ColorRole, type ThemeName } from './tokens.ts';
import { colorsV2 } from './look.ts';
import type { Palette } from './contrast.ts';
import { ansi } from './tokens.ts';

/**
 * Design v4 study: three candidate visual directions, rendered side by side in the screen lab only.
 * Nothing here reaches a window: `directionsCss()` is written to `dist/directions.css`, which only the lab preview imports, and every
 * rule is scoped to `:root[data-direction="…"]`, an attribute only the lab toolbar sets. The shipped look stays `tokens.ts` + `look.ts`.
 *
 *  - A "Graphite": one flat neutral plane, three tonal steps, hairline structure, the system face (optical sizes), a state rail.
 *  - B "Layered": chrome recedes, the work comes forward. Each chat sits on a lifted sheet; regions are split by gutters, not lines.
 *  - C "Slate": a cool blue-slate neutral family that shares its hue with the steel accent; numbers in mono; denser chrome.
 */
export const DIRECTIONS = ['a', 'b', 'c'] as const;
export type Direction = (typeof DIRECTIONS)[number];
export const DIRECTION_ATTR = 'data-direction';
export const DIRECTION_NAMES: Record<Direction, string> = { a: 'Graphite', b: 'Layered', c: 'Slate' };

const ok = (l: number, c: number, h: number, a?: number) => `oklch(${l} ${c} ${h}${a === undefined ? '' : ` / ${a}`})`;
const tint = (role: string, pct: number) => `color-mix(in srgb, var(--idx-${role}) ${pct}%, transparent)`;
const FH = 240;

/** Neutral ladders. A is chroma 0. B is a hair warm (paper on a desk). C is blue-slate (hue 250). */
const gA = (l: number, a?: number) => ok(l, 0, 0, a);
const gB = (l: number, a?: number) => ok(l, 0.003, 70, a);
const gC = (l: number, c = 0.012, a?: number) => ok(l, c, 252, a);

type Over = Partial<Record<ColorRole, string>>;

const A: Record<ThemeName, Over> = {
  dark: {
    background: gA(0.205), sidebar: gA(0.24), card: gA(0.25), well: gA(0.16), message: gA(0.268), composer: gA(0.29), popover: gA(0.292),
    foreground: gA(0.955), 'foreground-strong': gA(0.99), 'muted-foreground': gA(0.78), 'subtle-foreground': gA(0.76), 'composer-placeholder': gA(0.68),
    'sidebar-foreground': gA(0.93), 'sidebar-muted-foreground': gA(0.76), 'sidebar-subtle-foreground': gA(0.74),
    border: gA(1, 0.11), 'sidebar-border': gA(1, 0.1), input: gA(1, 0.14),
    'overlay-hover': gA(1, 0.05), 'overlay-pressed': gA(1, 0.08), 'overlay-selected': gA(1, 0.11),
    'accent-surface': tint('focus', 20),
    'well-border': gA(1, 0.06),
  },
  light: {
    background: gA(0.972), sidebar: gA(0.94), card: gA(1), well: gA(0.99), message: gA(0.925), composer: gA(1), popover: gA(1),
    foreground: gA(0.21), 'foreground-strong': gA(0.15), 'muted-foreground': gA(0.47), 'subtle-foreground': gA(0.49),
    'sidebar-foreground': gA(0.21), 'sidebar-muted-foreground': gA(0.45),
    border: gA(0.2, 0.1), 'sidebar-border': gA(0.2, 0.09),
    'overlay-hover': gA(0.2, 0.05), 'overlay-pressed': gA(0.2, 0.08), 'overlay-selected': gA(0.2, 0.1),
  },
};

const B: Record<ThemeName, Over> = {
  dark: {
    /* The desk (sidebar, gutters) is the darkest; the chat sheet is the page; raised things step up from it. */
    sidebar: gB(0.155), background: gB(0.218), card: gB(0.255), well: gB(0.176), message: gB(0.278), composer: gB(0.302), popover: gB(0.305),
    foreground: gB(0.955), 'foreground-strong': gB(0.99), 'muted-foreground': gB(0.79), 'subtle-foreground': gB(0.77), 'composer-placeholder': gB(0.69),
    'sidebar-foreground': gB(0.93), 'sidebar-muted-foreground': gB(0.74), 'sidebar-subtle-foreground': gB(0.72),
    border: gB(1, 0.09), 'sidebar-border': gB(1, 0), input: gB(1, 0.13),
    'overlay-hover': gB(1, 0.05), 'overlay-pressed': gB(1, 0.08), 'overlay-selected': gB(1, 0.1),
    'accent-surface': tint('focus', 18),
    'well-border': gB(1, 0.05),
  },
  light: {
    sidebar: gB(0.938), background: gB(0.97), card: gB(1), well: gB(0.99), message: gB(0.92), composer: gB(1), popover: gB(1),
    foreground: gB(0.22), 'foreground-strong': gB(0.16), 'muted-foreground': gB(0.47), 'subtle-foreground': gB(0.49),
    'sidebar-foreground': gB(0.22), 'sidebar-muted-foreground': gB(0.44),
    border: gB(0.25, 0.105), 'sidebar-border': gB(0.25, 0),
    'overlay-hover': gB(0.25, 0.058), 'overlay-pressed': gB(0.25, 0.08), 'overlay-selected': gB(0.25, 0.1),
  },
};

const C: Record<ThemeName, Over> = {
  dark: {
    sidebar: gC(0.16, 0.014), background: gC(0.205), card: gC(0.24, 0.014), well: gC(0.16, 0.013), message: gC(0.268, 0.016), composer: gC(0.282, 0.014), popover: gC(0.29, 0.014),
    foreground: gC(0.955, 0.005), 'foreground-strong': gC(0.99, 0.003), 'muted-foreground': gC(0.79, 0.014), 'subtle-foreground': gC(0.77, 0.014), 'composer-placeholder': gC(0.69, 0.014),
    'sidebar-foreground': gC(0.93, 0.006), 'sidebar-muted-foreground': gC(0.75, 0.014), 'sidebar-subtle-foreground': gC(0.73, 0.014),
    border: gC(0.85, 0.03, 0.12), 'sidebar-border': gC(0.85, 0.03, 0.1), input: gC(0.85, 0.03, 0.16),
    'overlay-hover': gC(0.9, 0.02, 0.055), 'overlay-pressed': gC(0.9, 0.02, 0.085), 'overlay-selected': gC(0.9, 0.02, 0.11),
    'accent-solid': ok(0.545, 0.115, 245), 'accent-strong': ok(0.47, 0.11, 245), 'focus': ok(0.76, 0.095, FH), 'focus-text': ok(0.82, 0.085, FH), 'accent-text': ok(0.82, 0.085, FH),
    'accent-surface': tint('focus', 22),
    'well-border': gC(0.85, 0.03, 0.06),
  },
  light: {
    sidebar: gC(0.94, 0.009), background: gC(0.972, 0.005), card: gC(1, 0), well: gC(0.99, 0.003), message: gC(0.92, 0.013), composer: gC(1, 0), popover: gC(1, 0),
    foreground: gC(0.22, 0.02), 'foreground-strong': gC(0.16, 0.02), 'muted-foreground': gC(0.46, 0.02), 'subtle-foreground': gC(0.48, 0.02),
    'sidebar-foreground': gC(0.22, 0.02), 'sidebar-muted-foreground': gC(0.44, 0.02),
    border: gC(0.3, 0.04, 0.11), 'sidebar-border': gC(0.3, 0.04, 0.1),
    'overlay-hover': gC(0.3, 0.04, 0.058), 'overlay-pressed': gC(0.3, 0.04, 0.085), 'overlay-selected': gC(0.3, 0.04, 0.115),
    'accent-solid': ok(0.47, 0.1, 245), 'focus': ok(0.47, 0.1, FH),
  },
};

const TABLE: Record<Direction, Record<ThemeName, Over>> = { a: A, b: B, c: C };

/** The full role table a direction paints (the live dark/light look with the direction's overrides on top). */
export function directionColors(d: Direction, t: ThemeName): Record<ColorRole, string> {
  return applyAliases({ ...colorsV2[t], ...TABLE[d][t] } as Record<ColorRole, string>);
}

/** The palette the contrast engine measures for a direction (`measure(t, PAIRS, directionPalette(d))`). */
export const directionPalette = (d: Direction): Palette => ({
  colors: { light: directionColors(d, 'light'), dark: directionColors(d, 'dark') },
  ansi: { light: ansi.light, dark: ansi.dark },
});

/** Shared (theme-independent) overrides per direction: faces, type steps, radii, sizes, shadows. */
const SHARED: Record<Direction, Record<string, string>> = {
  a: {
    'idx-font-sans': '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif',
    'idx-radius-lg': '12px', 'idx-radius-xl': '14px', 'idx-radius-md': '8px',
  },
  b: {
    'idx-radius-lg': '12px', 'idx-radius-xl': '16px',
    'idx-text-title-page': '30px', 'idx-leading-title-page': '36px',
  },
  c: {
    'idx-radius-lg': '10px', 'idx-radius-xl': '12px', 'idx-radius-md': '6px',
  },
};

const SHADOW: Record<Direction, Record<ThemeName, Record<string, string>>> = {
  a: {
    dark: { 'idx-shadow-composer': '0 0 0 1px rgb(255 255 255 / 0.03), 0 10px 28px -10px rgb(0 0 0 / 0.65)', 'idx-shadow-menu': '0 16px 40px -8px rgb(0 0 0 / 0.6), 0 2px 6px rgb(0 0 0 / 0.3)' },
    light: { 'idx-shadow-composer': '0 1px 2px rgb(0 0 0 / 0.06), 0 10px 28px -12px rgb(0 0 0 / 0.14)' },
  },
  b: {
    dark: {
      'idx-shadow-composer': '0 1px 0 rgb(255 255 255 / 0.05) inset, 0 14px 36px -12px rgb(0 0 0 / 0.7)',
      'idx-shadow-menu': '0 1px 0 rgb(255 255 255 / 0.06) inset, 0 20px 48px -10px rgb(0 0 0 / 0.7), 0 2px 8px rgb(0 0 0 / 0.35)',
      'dv-sheet': '0 1px 0 rgb(255 255 255 / 0.045) inset, 0 0 0 1px rgb(255 255 255 / 0.035), 0 18px 40px -24px rgb(0 0 0 / 0.8)',
      'dv-sheet-focus': '0 1px 0 rgb(255 255 255 / 0.07) inset, 0 0 0 1px rgb(255 255 255 / 0.07), 0 18px 40px -20px rgb(0 0 0 / 0.85)',
    },
    light: {
      'idx-shadow-composer': '0 1px 2px rgb(30 25 15 / 0.06), 0 12px 32px -14px rgb(30 25 15 / 0.18)',
      'dv-sheet': '0 0 0 1px rgb(30 25 15 / 0.06), 0 1px 2px rgb(30 25 15 / 0.05), 0 12px 32px -20px rgb(30 25 15 / 0.2)',
      'dv-sheet-focus': '0 0 0 1px rgb(30 25 15 / 0.09), 0 2px 4px rgb(30 25 15 / 0.06), 0 16px 40px -20px rgb(30 25 15 / 0.26)',
    },
  },
  c: {
    dark: { 'idx-shadow-composer': '0 0 0 1px rgb(150 180 230 / 0.05), 0 10px 28px -10px rgb(0 5 20 / 0.7)' },
    light: { 'idx-shadow-composer': '0 1px 2px rgb(10 20 40 / 0.06), 0 10px 28px -12px rgb(10 20 40 / 0.14)' },
  },
};

const decl = (name: string, value: string) => `  --${name}: ${value};`;

/** CSS for the three directions, scoped to the lab-only root attribute. */
export function directionsCss(): string {
  const out: string[] = ['/* Generated by @idx/tokens (src/directions.ts). Lab only: never imported by a window. */'];
  for (const d of DIRECTIONS) {
    const R = `:root[${DIRECTION_ATTR}="${d}"]`;
    for (const t of ['dark', 'light'] as const) {
      out.push(`${R}[data-theme="${t}"], ${R} [data-theme="${t}"] {`);
      for (const [k, v] of Object.entries(TABLE[d][t])) out.push(decl(`idx-${k}`, v!));
      for (const [k, v] of Object.entries(SHADOW[d][t] ?? {})) out.push(decl(k, v));
      out.push('}');
    }
    out.push(`${R} {`, ...Object.entries(SHARED[d]).map(([k, v]) => decl(k, v)), '}');
  }
  return `${out.join('\n')}\n`;
}
