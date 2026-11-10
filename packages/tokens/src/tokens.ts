import { parseColor, rgbaToHex } from './color.ts';

export type ThemeName = 'light' | 'dark';

/**
 * IDX accent (IDX-54, "calm palette"): there is no chromatic brand accent. Primary actions are ink, matching the app
 * icon (a graphite tile with a warm-white bubble): dark mode fills them warm off-white with charcoal text, light mode
 * fills them graphite with warm-white text. The one hue in the chrome is FOCUS: a muted steel blue (hue 240, chroma
 * ≤ .08) for focus rings and text selection, chosen because a neutral ring disappears next to a neutral primary
 * button, and steel blue is the quietest hue that still reads as "focus" (macOS / Claude convention).
 * No purple anywhere: no token may sit at hue 270–320 with chroma > .05 (tested; ANSI magenta is exempt).
 */
export const FOCUS_HUE = 240;
/** The forbidden band (OKLCH hue, degrees) and the chroma above which a colour counts as purple. */
export const NO_PURPLE = { from: 270, to: 320, maxChroma: 0.05 } as const;

const oklch = (l: number, c: number, h: number, a?: number) => `oklch(${l} ${c} ${h}${a === undefined ? '' : ` / ${a}`})`;
const tint = (role: string, pct: number) => `color-mix(in srgb, var(--idx-${role}) ${pct}%, transparent)`;

/** Warm neutral (Proposal A): hue 85, a hair of chroma so greys read as paper/charcoal, not blue-black. */
const NH = 85;
const n = (l: number, c = 0.005, a?: number) => oklch(l, c, NH, a);

export const COLOR_ROLES = [
  'background', 'foreground', 'foreground-strong', 'card', 'popover',
  'primary', 'primary-foreground', 'primary-hover', 'secondary', 'muted', 'muted-foreground', 'subtle-foreground',
  'hover', 'message', 'border', 'input', 'field-border', 'ring', 'selection',
  'error', 'error-foreground', 'error-surface', 'error-contrast', 'success', 'success-foreground', 'success-surface',
  'warning', 'warning-foreground', 'warning-surface', 'warning-border', 'info', 'info-foreground', 'info-surface',
  'sidebar', 'sidebar-foreground', 'sidebar-muted-foreground', 'sidebar-subtle-foreground', 'sidebar-border',
  'sidebar-row-hover', 'sidebar-row-active', 'sidebar-row-selected', 'sidebar-guide',
  'tab-active', 'project-icon',
  'scrollbar-thumb', 'scrollbar-thumb-hover',
  'status-working', 'status-approval', 'status-input', 'status-plan', 'status-done', 'status-error', 'status-idle',
  'attn-needs', 'attn-needs-foreground', 'attn-error', 'attn-error-foreground', 'attn-new', 'attn-running', 'attn-info',
  'well', 'well-foreground', 'well-muted', 'well-border', 'well-raised',
  'diff-add', 'diff-add-surface', 'diff-del', 'diff-del-surface',
  'syntax-keyword', 'syntax-string', 'syntax-comment', 'syntax-function', 'syntax-constant',
  'syntax-parameter', 'syntax-punctuation',
  'backdrop',
  'project-1', 'project-2', 'project-3', 'project-4', 'project-5', 'project-6', 'project-7',
  'cli-claude', 'cli-gemini', 'cli-antigravity', 'cli-grok', 'cli-cursor', 'cli-kimi',
] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];

/**
 * Everything that paints on the code well (syntax, diff rows), per theme. The well follows the theme like claude.ai's
 * code blocks (IDX-58, measured from claude.ai's own CSS: `bg-surface-1` = #fcfcfb in light, #151515 in dark): a
 * near-white well with a hairline in light, a deep charcoal well in dark. Each set is measured against its own well.
 */
const onWellDark = {
  'well-foreground': n(0.92, 0.008), 'well-muted': n(0.72, 0.011),
  'well-border': n(1, 0, 0.08), 'well-raised': n(1, 0, 0.09),
  'diff-add': oklch(0.74, 0.14, 152), 'diff-add-surface': tint('diff-add', 15),
  'diff-del': oklch(0.7, 0.16, 18), 'diff-del-surface': tint('diff-del', 15),
  /* Keyword is sea-teal (h 195), not violet: sits between string green (150) and function blue (240). */
  'syntax-keyword': oklch(0.8, 0.085, 195),
  'syntax-string': oklch(0.83, 0.11, 150),
  'syntax-comment': n(0.68, 0.012),
  'syntax-function': oklch(0.82, 0.09, 220),
  'syntax-constant': oklch(0.83, 0.1, 55),
  'syntax-parameter': oklch(0.8, 0.09, 15),
  'syntax-punctuation': n(0.76, 0.008),
} as const;
/** Light: the same hues, deepened to ink weight so each clears 4.5:1 on the near-white well. */
const onWellLight = {
  'well-foreground': n(0.27, 0.0075), 'well-muted': n(0.5, 0.012),
  'well-border': n(0.3, 0.02, 0.1), 'well-raised': n(0.3, 0.02, 0.05),
  'diff-add': oklch(0.56, 0.13, 152), 'diff-add-surface': tint('diff-add', 16),
  'diff-del': oklch(0.56, 0.17, 22), 'diff-del-surface': tint('diff-del', 14),
  'syntax-keyword': oklch(0.48, 0.085, 200),
  'syntax-string': oklch(0.5, 0.12, 150),
  'syntax-comment': n(0.53, 0.012),
  'syntax-function': oklch(0.5, 0.12, 220),
  'syntax-constant': oklch(0.52, 0.12, 50),
  'syntax-parameter': oklch(0.52, 0.14, 18),
  'syntax-punctuation': n(0.42, 0.008),
} as const;

/**
 * IDX-424 (Rahul: "I did not ask for different shades of folders"): a project's folder icon is ONE calm shared colour
 * (`project-icon`, a warm neutral a step quieter than the row text). The seven slots below are only ever painted when the
 * person picks one in the project menu ("Project colour"); nothing assigns them automatically any more. Chroma is lowered
 * (light .13; dark keeps .15: lower, the olive slot drifts within 0.1 OKLab of the warning amber) so a chosen colour marks the project without shouting.
 *
 * History: per-project accents (IDX-182, raised in IDX-379): seven hues that tell projects apart at a glance on a small icon (never a
 * fill). Hue 270–320 is skipped on purpose (no purple). IDX-379: chroma was .095–.1, which read as grey at 14px, so one hue
 * looked "special" and the rest looked unset; now every slot is clearly a colour (chroma ≥ .095 after gamut mapping, most .12–.16, 3:1 on
 * the window and the sidebar, tested).
 * IDX-414: red is only for danger, so no slot sits in the red/orange/amber band of the error and warning tokens (the old Red 28, Amber 62
 * and Pink 352 read as an error or a warning): the seven hues run olive to pink, and a test keeps every slot at least 0.10 OKLab away from
 * error, warning and the approval status in both themes.
 */
export const PROJECT_ACCENT_HUES = [108, 134, 162, 198, 226, 262, 336] as const;
const projectAccents = (l: number, c: number) => Object.fromEntries(PROJECT_ACCENT_HUES.map((h, i) => [`project-${i + 1}`, oklch(l, c, h)])) as Record<`project-${1 | 2 | 3 | 4 | 5 | 6 | 7}`, string>;

/**
 * IDX-712: the optional CLI mark colours (Settings ▸ Appearance ▸ CLI marks ▸ Colour; monochrome is the default). They only tint the
 * two letters and the hairline of a mark, which already name the CLI, so colour is never the only cue. Same rules as the project
 * accents: no purple (270–320), nothing in the red / amber band of error, warning and Needs you (Claude's own brand orange would sit
 * right in it, so Claude gets a rose instead), 3:1 on the window and the sidebar, and each CLI its own hue.
 */
export const CLI_MARK_HUES = { claude: 336, gemini: 250, antigravity: 196, grok: 216, cursor: 150, kimi: 115 } as const;
const cliAccents = (l: number, c: number) => Object.fromEntries(Object.entries(CLI_MARK_HUES).map(([k, h]) => [`cli-${k}`, oklch(l, c, h)])) as Record<`cli-${keyof typeof CLI_MARK_HUES}`, string>;

export const colors: Record<ThemeName, Record<ColorRole, string>> = {
  light: {
    /* Ivory paper. Deep enough (L .972) that a white card still steps ≥1.08:1 off it. */
    background: n(0.972, 0.007), foreground: n(0.27, 0.0075), 'foreground-strong': n(0.2, 0.0075),
    card: n(1, 0), popover: n(1, 0),
    /* Graphite ink, like the icon tile; hover lifts a step. */
    primary: n(0.27, 0.0075), 'primary-foreground': n(0.985, 0.004),
    'primary-hover': n(0.36, 0.008),
    secondary: n(0.3, 0.02, 0.045), muted: n(0.3, 0.02, 0.06), 'muted-foreground': n(0.5, 0.012), 'subtle-foreground': n(0.52, 0.012),
    hover: n(0.3, 0.02, 0.065), message: n(0.92, 0.011),
    border: n(0.87, 0.012), input: n(0.82, 0.013),
    /* IDX-588: the edge of a text field is the only cue that it is one (WCAG 1.4.11): 3:1 on the window, cards and the sidebar. */
    'field-border': n(0.62, 0.012),
    ring: oklch(0.55, 0.075, FOCUS_HUE), selection: oklch(0.62, 0.07, FOCUS_HUE, 0.24),
    error: oklch(0.55, 0.2, 22), 'error-foreground': oklch(0.5, 0.19, 22), 'error-surface': tint('error', 8),
    'error-contrast': '#ffffff',
    success: oklch(0.6, 0.14, 152), 'success-foreground': oklch(0.47, 0.12, 152), 'success-surface': tint('success', 9),
    warning: oklch(0.72, 0.15, 62), 'warning-foreground': oklch(0.48, 0.12, 55), 'warning-surface': tint('warning', 10),
    'warning-border': tint('warning', 55),
    info: oklch(0.58, 0.14, 240), 'info-foreground': oklch(0.48, 0.14, 245), 'info-surface': tint('info', 8),
    sidebar: n(0.946, 0.01), 'sidebar-foreground': n(0.27, 0.0075), 'sidebar-muted-foreground': n(0.44, 0.012), 'sidebar-subtle-foreground': n(0.48, 0.012),
    'sidebar-border': n(0.87, 0.012), 'sidebar-row-hover': n(0.3, 0.02, 0.06), 'sidebar-row-active': n(1, 0),
    'sidebar-row-selected': n(0.985, 0.004),
    /* IDX-424 layer cues without hue: the hairline that ties a project's chats to it, the raised tab in front, the one folder colour. */
    'sidebar-guide': n(0.3, 0.02, 0.13), 'tab-active': n(1, 0), 'project-icon': n(0.5, 0.02),
    'scrollbar-thumb': n(0.82, 0.01), 'scrollbar-thumb-hover': n(0.7, 0.01),
    /* IDX-424: a step deeper than before (3.1-3.4:1 on the sidebar was the floor); now every shape clears ~3.6:1. */
    'status-working': oklch(0.55, 0.11, 215), 'status-approval': oklch(0.6, 0.15, 58),
    'status-input': oklch(0.5, 0.17, 255), 'status-plan': oklch(0.56, 0.09, 180),
    'status-done': oklch(0.56, 0.11, 152), 'status-error': oklch(0.57, 0.19, 18), 'status-idle': n(0.66, 0.01),
    /*
     * IDX-636 (attention audit IDX-630, ATT-04): the attention palette. Amber means Needs you and nothing else; red is the error reason;
     * a new reply is ink, running is grey (shape carries it), a notice that is not about a chat is neutral. `-foreground` = the same hue
     * at text contrast (4.5:1 on the sidebar).
     */
    'attn-needs': oklch(0.6, 0.15, 58), 'attn-needs-foreground': oklch(0.48, 0.12, 55),
    'attn-error': oklch(0.57, 0.19, 18), 'attn-error-foreground': oklch(0.5, 0.19, 22),
    'attn-new': n(0.2, 0.0075), 'attn-running': n(0.66, 0.01), 'attn-info': n(0.5, 0.012),
    /* Near-white well, a hair lighter than the ivory page (claude.ai: #fcfcfb); its hairline carries the edge. */
    well: n(0.99, 0.004),
    ...onWellLight,
    backdrop: n(0.3, 0.02, 0.16),
    ...projectAccents(0.55, 0.13),
    ...cliAccents(0.55, 0.13),
  },
  dark: {
    /* IDX-962 dark is the primary theme (cool ink, hue 250). Elevation, lightest at the top of a stack:
       well 0.11 < sidebar 0.13 < background 0.20 < card 0.27 < popover 0.31 < message 0.35.
       Steps stay at least 1.08 apart (a closer ladder failed that floor). Not pure black. */
    background: n(0.2), foreground: n(0.93, 0.008), 'foreground-strong': n(0.975, 0.006),
    card: n(0.27), popover: n(0.31),
    /* Warm off-white, like the icon's chat bubble; charcoal text; hover dims a step. */
    primary: n(0.92, 0.01), 'primary-foreground': n(0.2, 0.0075),
    'primary-hover': n(0.85, 0.01),
    secondary: n(0.95, 0.01, 0.05), muted: n(0.95, 0.01, 0.07), 'muted-foreground': n(0.8, 0.011), 'subtle-foreground': n(0.73, 0.011),
    hover: n(0.95, 0.01, 0.07), message: n(0.33, 0.0065),
    border: n(0.95, 0.01, 0.11), input: n(0.95, 0.01, 0.16),
    'field-border': n(0.95, 0.01, 0.46),
    ring: oklch(0.72, 0.07, FOCUS_HUE), selection: oklch(0.62, 0.07, FOCUS_HUE, 0.38),
    error: oklch(0.56, 0.19, 22), 'error-foreground': oklch(0.78, 0.12, 18), 'error-surface': tint('error', 14),
    'error-contrast': '#ffffff',
    success: oklch(0.7, 0.13, 152), 'success-foreground': oklch(0.8, 0.12, 152), 'success-surface': tint('success', 12),
    warning: oklch(0.76, 0.13, 65), 'warning-foreground': oklch(0.85, 0.1, 70), 'warning-surface': tint('warning', 9),
    'warning-border': tint('warning', 32),
    info: oklch(0.68, 0.11, 235), 'info-foreground': oklch(0.8, 0.09, 235), 'info-surface': tint('info', 12),
    sidebar: n(0.13), 'sidebar-foreground': n(0.92, 0.008), 'sidebar-muted-foreground': n(0.78, 0.011), 'sidebar-subtle-foreground': n(0.72, 0.011),
    'sidebar-border': n(0.95, 0.01, 0.09),
    /* IDX-424: hover was 1.06:1 (hard to see); selected a step higher so it reads as "raised", like the tab in front. */
    'sidebar-row-hover': n(0.24), 'sidebar-row-active': n(0.295), 'sidebar-row-selected': n(0.25),
    'sidebar-guide': n(0.95, 0.01, 0.12), 'tab-active': n(0.315), 'project-icon': n(0.72, 0.02),
    'scrollbar-thumb': n(1, 0, 0.12), 'scrollbar-thumb-hover': n(1, 0, 0.2),
    'status-working': oklch(0.78, 0.11, 205), 'status-approval': oklch(0.8, 0.14, 68),
    'status-input': oklch(0.7, 0.14, 255), 'status-plan': oklch(0.78, 0.08, 175),
    'status-done': oklch(0.75, 0.1, 152), 'status-error': oklch(0.7, 0.16, 18), 'status-idle': n(0.6, 0.01),
    'attn-needs': oklch(0.8, 0.14, 68), 'attn-needs-foreground': oklch(0.85, 0.1, 70),
    'attn-error': oklch(0.7, 0.16, 18), 'attn-error-foreground': oklch(0.78, 0.12, 18),
    'attn-new': n(0.975, 0.006), 'attn-running': n(0.6, 0.01), 'attn-info': n(0.8, 0.011),
    well: n(0.11),
    ...onWellDark,
    /* Dims (not just blurs) what is behind a dialog, so the palette lifts off a mid-dark window. */
    backdrop: n(0.13, 0.005, 0.55),
    ...projectAccents(0.78, 0.15),
    ...cliAccents(0.78, 0.15),
  },
};

/** Native window background (desktop main, before the renderer paints): the page background as hex (Electron). */
export const windowBackground: { dark: string; light: string } = {
  dark: rgbaToHex(parseColor(colors.dark.background)),
  light: rgbaToHex(parseColor(colors.light.background)),
};

export const font = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  mono: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
} as const;

/**
 * [font-size, line-height]. IDX-926 type scale (desktop critique, 4 Nov 2026: 57-76% of the characters on Home, Projects, New chat and
 * Settings were 12 px while answers were 15): four roles, nothing under 12.
 * - caption 12 (`3xs`, `2xs`): times, key hints, counts. Was 11 and 12.
 * - meta 13 (`xs`, the most used size): a row's second line, chips, descriptions, labels. Was 12. 13 is the macOS system body size.
 * - UI 14 (`sm`): buttons, menus, row titles, settings. Prose 15 (`prose`, `prompt`; 16 in a wide reading column, see `prose-idx`).
 * - titles: `base` 16 (card), `lg` 18 (section), `xl` 22 (page). `xl` was 20.
 */
export const text = {
  '3xs': ['12px', '16px'],
  '2xs': ['12px', '16px'],
  xs: ['13px', '18px'],
  'code-inline': ['13px', '18px'],
  code: ['13px', '20px'],
  sm: ['14px', '20px'],
  prompt: ['15px', '24px'],
  prose: ['15px', '24px'],
  base: ['16px', '24px'],
  lg: ['18px', '26px'],
  xl: ['22px', '30px'],
} as const satisfies Record<string, readonly [string, string]>;

/**
 * IDX-1156 title ladder (UI review 10 Nov 2026, problem 5): the step in `text` and the weight each kind of title takes, so a page,
 * a section and a card are never set at body size. Components use the `page-title`, `section-title` and `card-title` utilities
 * (styles.css), which read these vars; nothing sets a title size or weight by hand.
 */
export const titles = {
  page: { text: 'xl', weight: '600' },
  section: { text: 'lg', weight: '600' },
  card: { text: 'base', weight: '500' },
} as const satisfies Record<string, { text: keyof typeof text; weight: '400' | '500' | '600' | '700' }>;

/**
 * IDX-743: the native iPhone app's type, Apple's default (Large) Dynamic Type sizes for the iOS text styles in the SF system font
 * ([size, line height], points). React Native scales them with the iPhone's text size setting up to `maxFontScale`.
 * `button` is the iOS large button height.
 */
export const ios = {
  /**
   * Round 2 (4 Nov): nothing under 13 pt. `caption` (badges, tab labels) was 12; it is now the footnote size with a tighter line,
   * and `title2` fills the gap between a card title and the screen title. `code` is 13 so a 40-character command line fits a small iPhone.
   */
  text: {
    largeTitle: ['34px', '41px'], title: ['28px', '34px'], title2: ['22px', '28px'], title3: ['20px', '25px'], headline: ['17px', '22px'], body: ['17px', '22px'],
    prose: ['17px', '25px'],
    callout: ['16px', '21px'], subhead: ['15px', '20px'], footnote: ['13px', '18px'], caption: ['13px', '16px'], code: ['13px', '19px'],
  },
  weight: { bold: '700', semibold: '600', medium: '500', regular: '400' },
  /** The monospaced face for code (SF Mono is not exposed to apps by name; Menlo ships with iOS). */
  mono: 'Menlo',
  /**
   * Round 2: body text follows the iPhone's text size up to 2.4× (the accessibility sizes); rows and cards re-flow. Chrome that
   * cannot grow without breaking (large titles, tab labels, badges, chips, code) keeps its own smaller cap (`chromeFontScale`).
   */
  maxFontScale: 2.4,
  chromeFontScale: 1.4,
  /** Code keeps the old 1.6 cap: monospace lines are long, and wrapping them further helps nobody. */
  codeFontScale: 1.6,
  button: '50px',
  /** Alpha of the tinted button fill (iOS "tinted" style) and of list separators. */
  tintAlpha: 0.16,
  separatorAlpha: 0.7,
  /**
   * Motion (ms). `fast` presses and toggles, `base` sheets and screen pushes, `slow` the hold-to-allow fill on a serious request.
   * With Reduce Motion on, slides become cross-fades of `fast` length and nothing moves sideways.
   */
  motion: { fast: 160, base: 260, hold: 1200 },
} as const satisfies {
  text: Record<string, readonly [string, string]>; weight: Record<string, '400' | '500' | '600' | '700'>; mono: string; maxFontScale: number; chromeFontScale: number; codeFontScale: number; button: string; tintAlpha: number; separatorAlpha: number;
  motion: Record<string, number>;
};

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
  /** IDX-638: the one On/Off switch (every boolean setting): track and thumb; the hit target is the control-xs row around it. */
  'switch-w': '32px', 'switch-h': '18px', 'switch-thumb': '14px',
  icon: '16px', 'icon-sm': '14px', 'icon-status': '12px', 'icon-lg': '20px',
  /**
   * Reading width (IDX-18, IDX-231). `chat` is the floor and the Narrow width; in a wide chat column the transcript and composer
   * grow to `chat-share` of the column (a container-query width) up to `chat-max` (Medium), centred. `chat-wide` is Wide.
   * Auto grows the same way up to `chat-auto-max`: identical to Medium until the column passes `chat-max / chat-share` (about 1550 px),
   * then it keeps widening to its cap. IDX-926: the cap is `chat-wide` (1152 px), 1.5x the prose line (`prose-measure`, 80ch of 16 px text):
   * sentences stop at a readable line and code, tables, tool output, cards, bubbles and the message box share ONE right edge 1.5x past
   * it. At 1800 px (IDX-406) the blocks ran to 1645 px while sentences stopped at about 770 px, which looked lopsided at 4K. Extra width
   * on a big window goes to the right panel and chat columns, not to a wider column.
   * (px here are CSS px; the window is zoomed by Display size, so a 3840 window at 150% has 2560 CSS px to draw in.)
   */
  /**
   * IDX-926: the longest line of answer prose (paragraphs, lists, headings, quotes). A wide reading column keeps its width for what
   * needs it (code, tables, diffs, step cards) while sentences stop at about 95 characters: at 4K Auto had them run to about 190.
   */
  'prose-measure': '80ch',
  /**
   * IDX-1161: the one reading measure. Prose, tables and code share one left and right edge, 720 px of content (about 92 characters of 16 px
   * text), at every window size where it fits; a column narrower than that fills it. Never narrower than 600 where the window allows.
   * Styles alias it as `--chat-measure`, the variable the message box is sized from.
   */
  'chat-measure': '720px',
  /** Ticket 1161: the widest a table or code block grows past the prose measure (same left edge, to the right), as far as its content needs. */
  'chat-wide-block': '1100px',
  chat: '736px', 'chat-share': '62cqw', 'chat-max': '960px', 'chat-wide': '1152px', 'chat-auto-max': '1152px', gutter: '20px', 'prose-gap': '0.65rem',
  /**
   * Transcript rhythm (IDX-27): `transcript` is the one gap between rows (turns, work folds, cards); `block-gap` above and below code
   * blocks and cards inside an answer; the user bubble tops out at `bubble-max` of the reading width; attachments in
   * a bubble are `attachment` thumbnails with the name capped at `attachment-name-max`; the preview fits `lightbox-*`.
   * IDX-152: an image Claude sent shows as a thumbnail up to `sent-thumb` on its longer side.
   */
  transcript: '24px', 'block-gap': '16px', 'bubble-max': '70%', 'details-tab': '240px', 'attachment-name-max': '160px', 'attachment-max': '96px', 'sent-thumb': '160px',
  'lightbox-w': '90vw', 'lightbox-h': '80vh',
  /** IDX-263-266 file previews in Details: the HTML frame's least height, a CSV cell's widest text, a notebook image output's tallest. */
  'checker': '16px', 'details-frame': '420px', 'details-cell': '280px', 'details-output': '320px',
  /** IDX-926: the right panel folded to its tab icons while its tab has nothing for this chat. */
  'panel-rail': '44px',
  panel: '540px', 'panel-min': '320px', 'rewind-panel': '480px', 'file-tree': '240px',
  /**
   * IDX-65 Browser panel: device W/H fields, the console drawer, the start page column, a tab title's cap. IDX-631: a tab never
   * shrinks below `browser-tab-min` (its title stays readable; tabs that do not fit go to "N more", by measured width).
   */
  'device-dim': '64px', 'console-drawer': '200px', 'browser-start': '560px', 'browser-tab-max': '180px', 'browser-tab-min': '96px', 'address-tag': '96px',
  /** IDX-657: the All tabs picker (search + list of every Browser tab). */
  'tab-picker': '400px',
  /** Transcript find bar (⌘F): the query field and the "n of m" counter. */
  'find-input': '200px', 'find-count': '72px',
  /** IDX-658: the Browser panel's Reports list beside the page (open), and its folded rail. */
  'reports-list': '232px', 'reports-rail': '36px',
  /** IDX-76 project / chat browser: dialog width and the list's height (the list virtualises inside it). */
  browser: '720px',
  /**
   * IDX-455 (IDX-454 Lane A) register pages (Archive, Projects): they fill the pane, chat keeps its reading width. `page-gutter` is the pane
   * padding (a container-query width: the page puts `@container` on its wrapper), `page-wide` the content's cap (the pane minus gutters),
   * `page-side` the side column (Recent chats); it shows from pane width `RENDERER.projects.recentChatsMinWidth`.
   */
  'page-gutter': 'clamp(20px, 2.2cqw, 48px)', 'page-wide': '100%', 'page-side': '480px',
  palette: '560px', dialog: '480px', /** IDX-792: the Guide reads as a page, not a 480 px card. */ 'dialog-wide': '720px', /** IDX-82: a menu with descriptions wraps them past this width. */ 'menu-max': '360px', toast: '320px', 'tooltip-max': '280px',
  /** IDX-792: Settings stays a readable column on a 4K window. */
  'settings-column': '840px',
  /** IDX-62: the Running tray (background tasks and subagents of a chat). */
  tray: '380px', 'tray-list-max': '360px',
  scrollbar: '6px', 'composer-min': '72px', 'composer-max': '320px', attachment: '44px',
  'empty-tile': '36px', 'palette-top': '64px',
  /** Settings ▸ Third-party notices (IDX-33): an expanded licence text scrolls past this height. */
  'licence-text-max': '320px',
  /** IDX-624 Settings ▸ Phone: the pairing QR code (large enough for a phone camera at arm's length). */
  'phone-qr': '200px',
  /**
   * IDX-624 phone app (apps/phone): phone sizes, not desktop ones. Body text 17px and 44px touch targets are Apple's
   * defaults; rows are tall enough for two lines; the pill radius rounds any height.
   */
  'phone-text': '17px', 'phone-touch': '44px', 'phone-row': '56px', 'phone-hairline': '1px', 'phone-pill': '999px',
  'phone-back-glyph': '34px', 'phone-field-tall': '140px', 'phone-panel-max': '40vh', 'phone-caps-tracking': '0.04em', 'phone-dot': '6px',
  'phone-full': '100%', 'phone-screen': '100dvh', 'phone-bubble-max': '85%', 'phone-round': '50%',
  /** Settings ▸ General ▸ Claude Code (IDX-47): the path field + Detect, and its status line, cap at this width. */
  'settings-field': '420px',
  /** Project strip: a tab ellipsizes down to this before the strip scrolls; hidden overflow fades out over this width. */
  'strip-tab-min': '96px', 'strip-fade': '24px',
  /**
   * IDX-189 top bar room: the tab strip never goes below
   * `strip-min` ("N more" and "+" plus a sliver of the front tab), so a 200-character name can no longer push the strip's buttons out of the bar.
   */
  'strip-min': '120px',
  /** Settings rows: a label column keeps this much width; a control that does not fit beside it wraps under it. */
  'row-label-min': '176px',
  /**
   * IDX-82 usage meter columns (window name | bar | percent | resets): fixed, so every meter's bar starts and ends at
   * the same x in a card and across cards, whatever the window name or reset text says.
   */
  'meter-label': '112px', 'meter-bar-min': '48px', 'meter-pct': '36px', 'meter-reset': '120px',
  /** Composer picker labels never truncate below this: an ellipsis always remains. */
  'picker-label-min': '48px',
  /** Hit area of a drag-to-resize handle (IDX-13); the visible line is a hairline. */
  'resize-handle': '6px',
} as const;

/**
 * `wide`: from this window width (CSS px, after Display size) the sidebar (and the Settings section list) docks; below it, it is a drawer.
 * IDX-938 (audit c041): 900, was 1000. A 1440 window at Display size Extra large is 960 CSS px and lost both; a 900 px window still
 * leaves the chat about 640 px beside a 256 px sidebar.
 */
export const breakpoints = { wide: 900 } as const;

/**
 * Numeric layout values used by positioning code (px). `floatTopInset` keeps floating layers (menus, tooltips,
 * dialogs) below the top bar: the macOS window buttons draw over that strip and it is a window-drag area, so a menu
 * row there would be hidden or unclickable (IDX-82). It is the `topbar` height.
 */
export const layout = { floatOffset: 6, viewportMargin: 8, floatTopInset: Number.parseInt(size.topbar, 10) } as const;

/**
 * Motion (IDX-61). Calm and quick, never bouncy: every curve stays inside 0..1 (no overshoot), and only opacity and
 * transform animate (never width/height/top/flex: the layout snaps once, the content eases in).
 *
 * Durations, by what moves:
 * - `fast` 120ms: state changes in place. Hover/press colour, row reveal, tooltips, chevrons, every exit.
 * - `base` 180ms: small floating layers entering. Menus, popovers, ⌘K, dialogs, toasts, the update pill.
 * - `slow` 240ms: big surfaces entering. Right panel, terminal drawer, sidebar, pop-out placeholders, a new message.
 * - `exit` 120ms: anything leaving is quicker than it came (the eye already knows what it was).
 * Curves (see `ease`): `out` for things arriving, `in` for leaving, `standard` for in-place state, `drawer` for
 * surfaces sliding from an edge. Distances: `rise` is how far a message/toast travels, `shift` a panel or drawer.
 * `stream-fade` is opacity only (a streaming reply's new block), so streamed text never moves.
 */
export const motion = {
  fast: '120ms', base: '180ms', slow: '240ms', exit: '120ms', 'stream-fade': '240ms', panel: '240ms',
  'press-scale': '0.97', 'popup-scale': '0.98', rise: '4px', shift: '12px',
  'pulse-period': '2000ms', 'skeleton-period': '2400ms',
  // IDX-651: the one loader (ui/Loader.tsx). `loader-period` is one smooth, linear turn; `loader-breathe` is the slow opacity breath a still
  // loader uses (sidebar rows, and every loader under reduced motion). Stepped timing (`steps()`) was dropped: a mark that jumps a sixth of a
  // turn and then holds for a third of a second reads as stuck (measured: 667 ms holds at the loop seam, live:loaders).
  'loader-period': '1100ms', 'loader-breathe': '1800ms',
} as const;

/** Every curve's y control points sit in 0..1: no spring, no overshoot (tested). */
export const ease = {
  standard: 'cubic-bezier(0.4, 0, 0.2, 1)',
  out: 'cubic-bezier(0.16, 1, 0.3, 1)',
  in: 'cubic-bezier(0.4, 0, 1, 1)',
  drawer: 'cubic-bezier(0.32, 0.72, 0, 1)',
} as const;

export const effect = {
  'grain-opacity': '0.035',
  'grain-size': '256px',
  'disabled-opacity': '0.64',
  'backdrop-blur': '4px',
  grain:
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='256' height='256'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
} as const;

/**
 * Floating surfaces (menus, ⌘K, toasts, composer). Light is opaque: at 80% a dark code well scrolling
 * underneath showed through as a 1.31:1 seam. Dark keeps a little glass (seam < 1.05:1, tested).
 */
export const themed: Record<ThemeName, Record<'glass-blur' | 'glass-saturate' | 'glass-opacity', string>> = {
  light: { 'glass-blur': '12px', 'glass-saturate': '1.14', 'glass-opacity': '100%' },
  dark: { 'glass-blur': '16px', 'glass-saturate': '1.08', 'glass-opacity': '90%' },
};

/**
 * What the \`surface-grain\` tile (fractal noise at grain-opacity) adds to a surface, measured from sRGB
 * screenshots of the sidebar in both themes: ≈ grey 185 at 1.76%. Contrast pairs paint it on grained surfaces.
 */
export const GRAIN_EFFECTIVE = 'rgb(185 185 185 / 0.0176)';

export const shadow: Record<ThemeName, Record<'xs' | 'composer' | 'menu' | 'dialog' | 'control-highlight', string>> = {
  light: {
    xs: '0 1px 2px rgb(40 30 10 / 0.05)',
    composer: '0 4px 20px -4px rgb(40 30 10 / 0.1)',
    menu: '0 8px 24px rgb(40 30 10 / 0.12), 0 2px 6px rgb(40 30 10 / 0.08)',
    dialog: '0 24px 64px -24px rgb(40 30 10 / 0.35)',
    'control-highlight': 'inset 0 1px 0 rgb(255 255 255 / 0.16)',
  },
  dark: {
    xs: '0 1px 2px rgb(0 0 0 / 0.25)',
    composer: '0 8px 28px -8px rgb(0 0 0 / 0.45)',
    menu: '0 8px 24px rgb(0 0 0 / 0.32), 0 2px 6px rgb(0 0 0 / 0.2)',
    dialog: 'inset 0 1px 0 rgb(255 255 255 / 0.05), 0 24px 72px -20px rgb(0 0 0 / 0.7)',
    'control-highlight': 'inset 0 1px 0 rgb(255 255 255 / 0.1)',
  },
};

/**
 * Terminal ANSI 16, painted on the code well of each theme (light: ink-weight hues on the near-white well; dark:
 * pastel hues on the charcoal well). Hues follow the status language: red = rose, yellow is a clean lemon (not
 * gold), blue/cyan are steel and sky. Magenta (h 325) is the terminal standard and the ONLY purple-ish colour IDX
 * paints: it appears only in terminal output, never as a UI accent (exempt from the no-purple test by name). Every
 * non-black entry clears 4.5:1 on its theme's well (brightBlack 3:1); "white" is the dim foreground in light.
 */
export const ANSI_NAMES = [
  'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite',
] as const;
export type AnsiName = (typeof ANSI_NAMES)[number];
export const ansi: Record<ThemeName, Record<AnsiName, string>> = {
  dark: {
    black: n(0.34, 0.008), red: oklch(0.71, 0.16, 20), green: oklch(0.77, 0.14, 150), yellow: oklch(0.87, 0.13, 105),
    blue: oklch(0.73, 0.12, 250), magenta: oklch(0.74, 0.13, 325), cyan: oklch(0.79, 0.1, 205), white: n(0.88, 0.008),
    brightBlack: n(0.6, 0.01), brightRed: oklch(0.79, 0.13, 20), brightGreen: oklch(0.85, 0.13, 150),
    brightYellow: oklch(0.93, 0.12, 105), brightBlue: oklch(0.81, 0.1, 250), brightMagenta: oklch(0.82, 0.11, 325),
    brightCyan: oklch(0.87, 0.09, 205), brightWhite: n(0.97, 0.005),
  },
  light: {
    black: n(0.27, 0.0075), red: oklch(0.52, 0.18, 22), green: oklch(0.5, 0.13, 150), yellow: oklch(0.54, 0.11, 105),
    blue: oklch(0.5, 0.14, 252), magenta: oklch(0.52, 0.16, 325), cyan: oklch(0.52, 0.09, 210), white: n(0.48, 0.008),
    brightBlack: n(0.62, 0.01), brightRed: oklch(0.46, 0.17, 22), brightGreen: oklch(0.44, 0.12, 150),
    brightYellow: oklch(0.48, 0.1, 105), brightBlue: oklch(0.44, 0.14, 252), brightMagenta: oklch(0.46, 0.15, 325),
    brightCyan: oklch(0.45, 0.08, 210), brightWhite: n(0.36, 0.008),
  },
};
/** CSS custom-property name of an ANSI entry: `brightBlue` → `--idx-ansi-bright-blue`. */
export const ansiVar = (name: AnsiName) => `--idx-ansi-${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

/** IDX-624: a pairing QR code is dark on light in both themes (phone cameras read that reliably; inverted codes are not guaranteed). */
export const QR_CODE = { ink: '#000000', paper: '#ffffff' } as const;

/** Terminal selection over the code well, per theme. */
export const TERMINAL_SELECTION: Record<ThemeName, string> = { dark: 'rgba(255,255,255,0.2)', light: 'rgba(40,30,10,0.16)' };

/** IDX-315: find-in-terminal highlights over the code well (opaque hex: the search addon paints with these). No purple. */
export const TERMINAL_FIND: Record<ThemeName, { match: string; active: string; ruler: string }> = {
  dark: { match: '#5a4a1c', active: '#a8801f', ruler: '#c9a227' },
  light: { match: '#f1dd9c', active: '#e8b92c', ruler: '#b8860b' },
};

export const terminalFont = { family: font.mono, size: 13, lineHeight: 1.2 } as const;

export function terminalTheme(t: ThemeName) {
  return {
    background: colors[t].well,
    foreground: colors[t]['well-foreground'],
    cursor: colors[t]['well-foreground'],
    selectionBackground: TERMINAL_SELECTION[t],
    ...ansi[t],
  };
}
