export type ThemeName = 'light' | 'dark';

/** IDX accent: indigo hue at the reference primary's lightness/chroma (spec §10). */
export const ACCENT = {
  hue: 277,
  light: { l: 0.488, c: 0.217, hex: '#4a42d6' },
  dark: { l: 0.571, c: 0.21, hex: '#5f60ef' },
} as const;

const oklch = (l: number, c: number, h: number) => `oklch(${l} ${c} ${h})`;
const tint = (role: string, pct: number) => `color-mix(in srgb, var(--idx-${role}) ${pct}%, transparent)`;

export const COLOR_ROLES = [
  'background', 'foreground', 'foreground-strong', 'card', 'popover',
  'primary', 'primary-foreground', 'secondary', 'muted', 'muted-foreground',
  'hover', 'message', 'border', 'input', 'ring',
  'error', 'error-foreground', 'error-surface', 'success', 'success-foreground', 'success-surface',
  'warning', 'warning-foreground', 'warning-surface', 'info', 'info-foreground', 'info-surface',
  'sidebar', 'sidebar-foreground', 'sidebar-muted-foreground', 'sidebar-border',
  'sidebar-row-hover', 'sidebar-row-active', 'sidebar-row-selected',
  'scrollbar-thumb', 'scrollbar-thumb-hover',
  'status-working', 'status-approval', 'status-input', 'status-plan', 'status-done', 'status-error',
  'well', 'well-foreground', 'well-muted', 'well-border',
  'diff-add', 'diff-add-surface', 'diff-del', 'diff-del-surface',
  'syntax-keyword', 'syntax-string', 'syntax-comment', 'syntax-function', 'syntax-constant',
  'syntax-parameter', 'syntax-punctuation',
  'backdrop',
] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];

/** Syntax palette: code wells are dark in both themes, so one palette serves both. */
const syntax = {
  'syntax-keyword': '#c4b5fd',
  'syntax-string': '#86efac',
  'syntax-comment': '#71717b',
  'syntax-function': '#93c5fd',
  'syntax-constant': '#fcd34d',
  'syntax-parameter': '#fda4af',
  'syntax-punctuation': '#a1a1aa',
} as const;

export const colors: Record<ThemeName, Record<ColorRole, string>> = {
  light: {
    background: '#fcfcfc', foreground: '#27272a', 'foreground-strong': '#18181b',
    card: '#ffffff', popover: '#ffffff',
    primary: oklch(ACCENT.light.l, ACCENT.light.c, ACCENT.hue), 'primary-foreground': '#ffffff',
    secondary: '#fafafa', muted: '#fafafa', 'muted-foreground': '#71717b',
    hover: '#f4f4f5', message: '#f4f4f5', border: '#e4e4e7', input: '#d4d4d8',
    ring: oklch(ACCENT.light.l, ACCENT.light.c, ACCENT.hue),
    error: '#fb2c36', 'error-foreground': '#c10007', 'error-surface': tint('error', 8),
    success: '#00bc7d', 'success-foreground': '#007a55', 'success-surface': tint('success', 8),
    warning: '#fe9a00', 'warning-foreground': '#bb4d00', 'warning-surface': tint('warning', 8),
    info: '#2b7fff', 'info-foreground': '#1447e6', 'info-surface': tint('info', 8),
    sidebar: '#fafafa', 'sidebar-foreground': '#27272a', 'sidebar-muted-foreground': '#71717b',
    'sidebar-border': '#e4e4e7', 'sidebar-row-hover': '#fcfcfc', 'sidebar-row-active': '#ffffff',
    'sidebar-row-selected': '#ffffff',
    'scrollbar-thumb': '#d9d9d9', 'scrollbar-thumb-hover': '#bfbfbf',
    'status-working': '#0084d1', 'status-approval': '#e17100', 'status-input': '#4f39f6',
    'status-plan': '#7f22fe', 'status-done': '#009966', 'status-error': '#e7000b',
    well: '#18181b', 'well-foreground': '#e4e4e7', 'well-muted': '#a1a1aa', 'well-border': '#27272a',
    'diff-add': '#00bc7d', 'diff-add-surface': tint('diff-add', 10),
    'diff-del': '#fb2c36', 'diff-del-surface': tint('diff-del', 10),
    ...syntax,
    backdrop: 'color-mix(in srgb, var(--idx-background) 60%, transparent)',
  },
  dark: {
    background: '#0a0a0a', foreground: '#f5f5f5', 'foreground-strong': '#fafafa',
    card: '#111111', popover: '#111111',
    primary: oklch(ACCENT.dark.l, ACCENT.dark.c, ACCENT.hue), 'primary-foreground': '#ffffff',
    secondary: 'rgba(255,255,255,0.03)', muted: 'rgba(255,255,255,0.03)', 'muted-foreground': '#818181',
    hover: 'rgba(255,255,255,0.04)',
    /* measured from gallery 24 (bubble reads ≈7% over #0a0a0a) */
    message: 'rgba(255,255,255,0.07)',
    border: 'rgba(255,255,255,0.06)', input: 'rgba(255,255,255,0.08)',
    ring: oklch(ACCENT.dark.l, ACCENT.dark.c, ACCENT.hue),
    error: '#fb4149', 'error-foreground': '#ff6467', 'error-surface': tint('error', 16),
    success: '#00bc7d', 'success-foreground': '#00d492', 'success-surface': tint('success', 16),
    warning: '#fe9a00', 'warning-foreground': '#ffb900', 'warning-surface': tint('warning', 16),
    info: '#2b7fff', 'info-foreground': '#51a2ff', 'info-surface': tint('info', 16),
    sidebar: '#000000', 'sidebar-foreground': '#f1f3f7', 'sidebar-muted-foreground': '#a3a3a3',
    'sidebar-border': 'rgba(255,255,255,0.08)', 'sidebar-row-hover': 'rgba(241,243,247,0.08)',
    'sidebar-row-active': 'rgba(241,243,247,0.11)', 'sidebar-row-selected': 'rgba(241,243,247,0.07)',
    'scrollbar-thumb': 'rgba(255,255,255,0.08)', 'scrollbar-thumb-hover': 'rgba(255,255,255,0.12)',
    'status-working': 'rgba(116,212,255,0.8)', 'status-approval': 'rgba(255,210,48,0.9)',
    'status-input': 'rgba(163,179,255,0.9)', 'status-plan': 'rgba(196,180,255,0.9)',
    'status-done': 'rgba(94,233,181,0.9)', 'status-error': 'rgba(255,100,103,0.9)',
    well: '#111111', 'well-foreground': '#e4e4e7', 'well-muted': '#a1a1aa',
    'well-border': 'rgba(255,255,255,0.06)',
    'diff-add': '#00bc7d', 'diff-add-surface': tint('diff-add', 14),
    'diff-del': '#fb4149', 'diff-del-surface': tint('diff-del', 14),
    ...syntax,
    backdrop: 'color-mix(in srgb, var(--idx-background) 60%, transparent)',
  },
};

/** Native window background (desktop main, before the renderer paints): same as the page background. */
export const windowBackground: { dark: string; light: string } = {
  dark: colors.dark.background,
  light: colors.light.background,
};

export const font = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  mono: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
} as const;

/** [font-size, line-height] */
export const text = {
  '3xs': ['10px', '14px'],
  '2xs': ['11px', '16px'],
  xs: ['12px', '16px'],
  'code-inline': ['12px', '16px'],
  code: ['13px', '20px'],
  sm: ['14px', '20px'],
  prompt: ['14px', '22px'],
  prose: ['14px', '22.75px'],
  base: ['16px', '24px'],
  lg: ['18px', '26px'],
  xl: ['20px', '28px'],
} as const satisfies Record<string, readonly [string, string]>;

export const radius = {
  sm: '6px', md: '8px', control: '8px', lg: '10px', xl: '14px', '2xl': '18px', '3xl': '22px', code: '12px',
} as const;

export const size = {
  spacing: '4px',
  /** Separator / outline width, focus ring width and its offset. */
  hairline: '1px', 'focus-ring': '2px', 'focus-offset': '1px',
  topbar: '52px', 'traffic-inset': '80px',
  sidebar: '256px', 'sidebar-min': '200px', 'session-card': '78px', 'row-slim': '36px',
  control: '32px', 'control-sm': '28px', 'control-xs': '24px', input: '30px',
  'menu-item': '28px', 'menu-min': '200px', badge: '18px', kbd: '20px',
  icon: '16px', 'icon-sm': '14px', 'icon-status': '12px',
  chat: '736px', 'chat-wide': '1152px', 'bubble-max': '80%', gutter: '20px', 'prose-gap': '0.65rem',
  panel: '540px', 'panel-min': '320px', 'file-tree': '240px',
  palette: '560px', dialog: '480px', toast: '320px', 'tooltip-max': '280px',
  scrollbar: '6px', 'composer-min': '72px', 'composer-max': '320px', attachment: '44px',
  'empty-tile': '36px', 'palette-top': '64px',
  /** Composer picker labels never truncate below this: an ellipsis always remains. */
  'picker-label-min': '48px',
  /** Hit area of a drag-to-resize handle (IDX-13); the visible line is a hairline. */
  'resize-handle': '6px',
} as const;

export const breakpoints = { wide: 1000 } as const;

/** Numeric layout values used by positioning code (px). */
export const layout = { floatOffset: 6, viewportMargin: 8 } as const;

export const motion = {
  fast: '150ms', base: '200ms', 'stream-fade': '600ms', panel: '0ms',
  'press-scale': '0.97', 'popup-scale': '0.98',
  'pulse-period': '2000ms', 'pulse-steps': '6', 'skeleton-period': '2400ms', 'skeleton-steps': '4',
} as const;

export const ease = {
  standard: 'cubic-bezier(0.4, 0, 0.2, 1)',
  drawer: 'cubic-bezier(0.32, 0.72, 0, 1)',
} as const;

export const effect = {
  'glass-opacity': '80%',
  'grain-opacity': '0.035',
  'grain-size': '256px',
  'disabled-opacity': '0.64',
  'backdrop-blur': '4px',
  grain:
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='256' height='256'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
} as const;

export const themed: Record<ThemeName, Record<'glass-blur' | 'glass-saturate', string>> = {
  light: { 'glass-blur': '12px', 'glass-saturate': '1.14' },
  dark: { 'glass-blur': '16px', 'glass-saturate': '1.08' },
};

export const shadow: Record<ThemeName, Record<'xs' | 'composer' | 'menu' | 'dialog' | 'control-highlight', string>> = {
  light: {
    xs: '0 1px 2px rgb(0 0 0 / 0.05)',
    composer: '0 12px 28px -18px rgb(0 0 0 / 0.4)',
    menu: '0 16px 40px -18px rgb(0 0 0 / 0.55)',
    dialog: '0 24px 64px -24px rgb(0 0 0 / 0.65)',
    'control-highlight': 'inset 0 1px 0 rgb(255 255 255 / 0.16)',
  },
  dark: {
    xs: 'none',
    composer: 'none',
    menu: '0 18px 44px -18px rgb(0 0 0 / 0.8)',
    dialog: 'inset 0 1px 0 rgb(255 255 255 / 0.04), 0 24px 72px -20px rgb(0 0 0 / 0.9)',
    'control-highlight': 'inset 0 1px 0 rgb(255 255 255 / 0.16)',
  },
};

const ANSI = {
  black: '#18181b', red: '#f87171', green: '#4ade80', yellow: '#facc15', blue: '#60a5fa',
  magenta: '#c084fc', cyan: '#22d3ee', white: '#e4e4e7', brightBlack: '#71717b', brightRed: '#fca5a5',
  brightGreen: '#86efac', brightYellow: '#fde047', brightBlue: '#93c5fd', brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9', brightWhite: '#fafafa',
} as const;

/** Terminal selection over the dark code well (both themes). */
export const TERMINAL_SELECTION = 'rgba(255,255,255,0.18)';

export const terminalFont = { family: font.mono, size: 13, lineHeight: 1.2 } as const;

export function terminalTheme(t: ThemeName) {
  return {
    background: colors[t].well,
    foreground: colors[t]['well-foreground'],
    cursor: colors[t]['well-foreground'],
    selectionBackground: TERMINAL_SELECTION,
    ...ANSI,
  };
}
