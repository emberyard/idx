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
/** Dark neutral chroma: effectively grey (the measured reference is chroma 0); the hue stays 85 so the family is one. */
const DC = 0.0015;
/** Design v5 greys, warm (the owner's mock: desk #0c0b0b, sheet #161514, raised #1c1b1a, lifted #1f1e1d, ink #eceae6 / #a9a59e / #7d7972, converted to OKLCH): the dark surface ladder and ink, used by the dark table only. */
const V5 = {
  sheet: oklch(0.1965, 0.0026, 68), raised: oklch(0.2228, 0.0025, 68), lifted: oklch(0.2357, 0.0024, 68),
  ink: oklch(0.9375, 0.0058, 85), ink2: oklch(0.7232, 0.0110, 82),
  /** Ticket 1899: the third ink (times, counts, hints). The mock's #7d7972 is 4.21:1 on the sheet; .676 is the quietest step that keeps 4.5:1 on every fill it sits on (lowest: 4.55 on a selected row of the sheet). */
  ink3: oklch(0.676, 0.0131, 80),
  /** Ticket 1899: your own message, 1.24:1 on the sheet, a step above the message box. */
  message: oklch(0.2775, 0.0023, 68),
} as const;

/**
 * IDX-1170 (colour overhaul, lane T): ONE meaning per colour, ONE colour per meaning (`meaning.ts` is the map; docs/design/design-language.md
 * §0 states it in one table). Four status hues, everything else is ink:
 *  - `danger`  red   (h 22): stop and read. High risk, a failed chat, an error, a destructive action, a meter at 100%. A mode name is never red (the bypass colour rule).
 *  - `attn`    amber (h 54-68): waits on YOU. Needs you (approval, question, plan), a limit you must act on, a meter at warn. Nothing else.
 *  - `ok`      green (h 152): done, allowed, saved.
 *  - `focus`   steel blue (h 240): where you are (focus ring, selection, links on the phone, a checked tick). Never a status. `focus-text` is the
 *    same hue as readable text (links; 4.5:1 on the page).
 * Working, idle, stopped, queued, info and warnings that need no action have NO hue: ink, a shape and a word. Each hue comes as a fill/glyph
 * (`x`), text (`x-text`, 4.5:1 on its own surface) and a tint (`x-surface`). `danger-solid` + `on-danger` is the one solid red (destructive
 * button, hold-to-allow). `overlay-hover/-pressed/-selected` are translucent state fills that read on any surface.
 * The old names (`error*`, `warning*`, `success*`, `status-approval/-done/-error`, `attn-needs*`, `attn-error*`, `hover`, `tab-active`,
 * `sidebar-row-hover/-active`) are ALIASES of the new tokens (`ROLE_ALIASES`): the same value, so lanes M, S and Y can move components over
 * and delete the alias. IDX-1172 (lane S) deleted `status-input`, `status-plan`, `info*`, `attn-new` and the Working hue outright.
 */
export const COLOR_ROLES = [
  'background', 'foreground', 'foreground-strong', 'card', 'popover',
  'primary', 'primary-foreground', 'primary-hover', 'primary-pressed', 'secondary', 'muted', 'muted-foreground', 'subtle-foreground', 'composer-placeholder',
  'hover', 'message', 'border', 'separator', 'muted-selected', 'popover-border', 'input', 'field-border', 'field-border-hover', 'ring', 'selection',
  'error', 'error-foreground', 'error-surface', 'error-contrast', 'success', 'success-foreground', 'success-surface',
  'warning', 'warning-foreground', 'warning-surface', 'warning-border',
  'sidebar', 'sidebar-foreground', 'sidebar-muted-foreground', 'sidebar-subtle-foreground', 'sidebar-header-foreground', 'sidebar-border',
  'sidebar-row-hover', 'sidebar-row-active', 'sidebar-guide',
  'tab-active', 'project-icon',
  'accent-solid', 'accent-on', 'accent-surface', 'accent-text', 'accent-strong', 'composer',
  'scrollbar-thumb', 'scrollbar-thumb-hover',
  'status-working', 'status-approval', 'status-done', 'status-error', 'status-idle',
  'attn-needs', 'attn-needs-foreground', 'attn-error', 'attn-error-foreground', 'attn-running',
  'danger', 'danger-text', 'danger-surface', 'danger-solid', 'on-danger',
  'attn', 'attn-text', 'attn-surface', 'attn-border', 'on-attn',
  'ok', 'ok-text', 'ok-surface', 'focus', 'focus-text',
  'overlay-hover', 'overlay-pressed', 'overlay-selected',
  'well', 'well-foreground', 'well-muted', 'well-border', 'well-raised',
  'diff-add', 'diff-add-surface', 'diff-del', 'diff-del-surface',
  'syntax-keyword', 'syntax-string', 'syntax-comment', 'syntax-function', 'syntax-constant',
  'syntax-parameter', 'syntax-punctuation',
  'backdrop',
  'project-1', 'project-2', 'project-3', 'project-4', 'project-5', 'project-6', 'project-7',
  'git-modified', 'git-added', 'git-untracked', 'git-deleted', 'git-renamed', 'git-conflict',
  'cli-claude', 'cli-gemini', 'cli-antigravity', 'cli-grok', 'cli-cursor', 'cli-kimi', 'cli-codex', 'cli-opencode', 'cli-dsh',
  'chart-1', 'chart-2', 'chart-3', 'chart-4',
  'context-messages', 'context-memory', 'context-servers', 'context-tools', 'context-other',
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
  /* Ticket 2034: added and removed lines are the ok and danger colours, quietly: a tint of each, its text ink for the sign and count. */
  'diff-add': oklch(0.82, 0.11, 152), 'diff-add-surface': tint('ok', 12),
  'diff-del': oklch(0.8, 0.11, 20), 'diff-del-surface': tint('danger', 14),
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
  'well-foreground': n(0.27, 0.0075),
  /* IDX-1194 (folded in by IDX-1259): line numbers on a diff tint were 4.05:1 at .50; .47 clears 4.5 and stays quieter than code ink. */
  'well-muted': n(0.47, 0.012),
  'well-border': n(0.3, 0.02, 0.1), 'well-raised': n(0.3, 0.02, 0.05),
  'diff-add': oklch(0.56, 0.13, 152), 'diff-add-surface': tint('diff-add', 16),
  /* Ticket 1191: the light well dropped to 0.94, so this ink steps down until a removed-count (text) still clears 4.5:1 on the well. */
  'diff-del': oklch(0.52, 0.17, 22), 'diff-del-surface': tint('diff-del', 14),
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
 * right in it). IDX-1259: Claude's rose (336) read as purple, and a teal read as wrong next to its coral burst, so Claude is its warm coral (40), between
 * error and warning, kept apart from both by lightness (it never marks a status),
 * 3:1 on the window and the sidebar, and each CLI its own hue.
 */
export const CLI_MARK_HUES = { claude: 40, gemini: 250, antigravity: 196, grok: 216, cursor: 150, kimi: 115 } as const;
/**
 * The three CLIs whose own mark is not a hue of the six above: Codex and OpenCode draw in plain ink (their brand is black and white), DeepSeek in its
 * blue (#4D6BFE, hue 262, below the purple band). Each has its own role so none borrows another CLI's colour.
 */
const cliBrandOthers = (t: 'light' | 'dark') => ({
  'cli-codex': t === 'light' ? n(0.3, 0.008) : n(0.9, 0.008),
  'cli-opencode': t === 'light' ? n(0.42, 0.008) : n(0.78, 0.008),
  'cli-dsh': t === 'light' ? oklch(0.55, 0.17, 262) : oklch(0.74, 0.14, 262),
});
/**
 * Chart series: four hues that belong to data, so a project-colour dot in the sidebar never means a series here. Same rules as the project
 * accents: clear of the red and amber band, no purple, 3:1 on the window, each hue at least 20 degrees from the next. IDX-1259: series 1
 * is Claude's coral (40, the CLI most charts show), then green, blue and teal; no rose (336 read as purple), no accent blue as series 1.
 */
export const CHART_HUES = [40, 145, 235, 190] as const;
const chartSeries = (l: number, c: number) => Object.fromEntries(CHART_HUES.map((h, i) => [`chart-${i + 1}`, oklch(l, c, h)])) as Record<`chart-${1 | 2 | 3 | 4}`, string>;
/**
 * The context bar's five data colours (Details ▸ Context): messages, memory and instructions, tool servers, built-in tools, everything else.
 * They colour that one bar and its rows and nothing else, so they are tokens of their own, not the accent, not a status colour and not a series.
 */
/**
 * Hues of the context bar's kinds. None may sit in the red or amber band (hue 10 to 95: danger is 22, attn is 57 to 72), because a kind of
 * context is not a state: colour must never mean "warning" on one meter and "kind of content" on the next (IDX-1541).
 */
export const CONTEXT_HUES = { messages: 240, memory: 140, servers: 280, tools: 190 } as const;
/** Ticket 2034: soft. Tool servers sit in the blue-to-violet band, so their chroma stays at the no-purple limit. */
const step = (v: number): number => Math.round(v * 1000) / 1000;
const contextSeries = (l: number, c: number) => ({
  'context-messages': oklch(l, c, CONTEXT_HUES.messages), 'context-memory': oklch(step(l + 0.02), step(c - 0.01), CONTEXT_HUES.memory),
  'context-servers': oklch(step(l - 0.02), NO_PURPLE.maxChroma, CONTEXT_HUES.servers), 'context-tools': oklch(l, c, CONTEXT_HUES.tools),
});
/**
 * Ticket 1783: the Files tree's git colours, the way VS Code reads them (modified ochre, added and untracked green, deleted red, renamed teal,
 * conflict orange). Text on the panel: 4.5:1 on the window and on a selected row in both themes (contrast.ts). `ls` is the lightness, `c` the chroma.
 */
const GIT_HUES = { modified: 70, added: 150, untracked: 168, deleted: 24, renamed: 205, conflict: 48 } as const;
const gitColours = (l: number, c: number) => Object.fromEntries(Object.entries(GIT_HUES).map(([k, h]) => [`git-${k}`, oklch(l, c, h)])) as Record<`git-${keyof typeof GIT_HUES}`, string>;
const cliAccents = (l: number, c: number) => Object.fromEntries(Object.entries(CLI_MARK_HUES).map(([k, h]) => [`cli-${k}`, oklch(l, c, h)])) as Record<`cli-${keyof typeof CLI_MARK_HUES}`, string>;

/**
 * IDX-1170: the old names that now point at a meaning token. `old: new` means "the old role has exactly the new role's value, in every theme";
 * a test (tokens.test.ts) keeps that true. A lane that moves a component off an old name deletes nothing here until the last use is gone
 * (the class guard, `apps/renderer/src/lib/tokenGuard.test.ts`, lists the files still on each); then it removes the entry and the role.
 */
export const ROLE_ALIASES = {
  error: 'danger-solid', 'error-foreground': 'danger-text', 'error-surface': 'danger-surface', 'error-contrast': 'on-danger',
  'status-error': 'danger', 'attn-error': 'danger', 'attn-error-foreground': 'danger-text',
  warning: 'attn', 'warning-foreground': 'attn-text', 'warning-surface': 'attn-surface', 'warning-border': 'attn-border',
  'status-approval': 'attn', 'attn-needs': 'attn', 'attn-needs-foreground': 'attn-text',
  success: 'ok', 'success-foreground': 'ok-text', 'success-surface': 'ok-surface', 'status-done': 'ok',
  ring: 'focus',
  // IDX-1172: Working has NO hue. The old role survives only as ink, for lane M's ChatSettings meter; delete it with that file's last use.
  'status-working': 'muted-foreground',
  hover: 'overlay-hover', 'tab-active': 'overlay-selected', 'sidebar-row-hover': 'overlay-hover', 'sidebar-row-active': 'overlay-selected',
} as const satisfies Partial<Record<string, string>>;
export type AliasedRole = keyof typeof ROLE_ALIASES;

/**
 * Old roles that are NOT aliases of a new token and still keep their own value: none. IDX-1172 removed the last ones (the Working hue, the
 * question square, the plan diamond, info blue, the phone's "new reply" ink). Kept as an empty list so the tests that read it stay honest.
 */
export const DEPRECATED_ROLES = [] as const;

/** Writes every alias from its target (call after a theme table has been built or overridden). */
export function applyAliases<T extends Record<string, string>>(table: T): T {
  const out: Record<string, string> = { ...table };
  for (const [old, now] of Object.entries(ROLE_ALIASES)) out[old] = out[now]!;
  return out as T;
}

/** The meaning tokens (see the header of COLOR_ROLES). Dark / light values: spec COLOUR-TYPE-SPEC §3.1 and §3.4. */
const meaning = {
  dark: {
    danger: oklch(0.7, 0.16, 22), 'danger-text': oklch(0.8, 0.11, 20), 'danger-surface': tint('danger', 16),
    'danger-solid': oklch(0.56, 0.19, 24), 'on-danger': oklch(0.985, 0.004, 85),
    attn: oklch(0.8, 0.14, 68), 'attn-text': oklch(0.86, 0.1, 72), 'attn-surface': tint('attn', 14), 'attn-border': tint('attn', 35), 'on-attn': oklch(0.2, 0.01, 85),
    ok: oklch(0.75, 0.1, 152), 'ok-text': oklch(0.82, 0.11, 152), 'ok-surface': tint('ok', 12),
    focus: oklch(0.735, 0.073, FOCUS_HUE), 'focus-text': oklch(0.8, 0.07, FOCUS_HUE),
    /* IDX-1259: the one accent IS the focus blue (#7fb0d3 on dark). Only the primary action, the selected sidebar row and the active tab paint it. */
    /* IDX-1259 r2: the button fill is a deeper, richer steel blue with near-white text (4.58:1); the light #7fb0d3 step stays the focus ring,
       the tab underline and the selected-row tint (`focus`), and `accent-text`. `accent-strong` is the pressed / hold-to-allow fill. */
    'accent-solid': oklch(0.55, 0.1, FOCUS_HUE), 'accent-on': oklch(0.985, 0.004, 85), 'accent-surface': tint('focus', 22),
    'accent-strong': oklch(0.45, 0.1, FOCUS_HUE),
    'accent-text': oklch(0.8, 0.07, FOCUS_HUE),
    /* Warm white over any surface: hover 6%, pressed 9%, selected 12% (IDX-1183; spec 3.2 says 11%, the darker sidebar needs 12 to stay >= 1.25 off itself): hover >= 1.10, selected >= 1.14 off hover against the surface, on sidebar, window, card and popover. */
    'overlay-hover': oklch(0.95, 0.01, NH, 0.06), 'overlay-pressed': oklch(0.95, 0.01, NH, 0.09), 'overlay-selected': oklch(0.95, 0.01, NH, 0.12),
  },
  light: {
    danger: oklch(0.55, 0.2, 24), 'danger-text': oklch(0.49, 0.19, 24), 'danger-surface': tint('danger', 9),
    'danger-solid': oklch(0.56, 0.19, 24), 'on-danger': oklch(0.985, 0.004, 85),
    attn: oklch(0.575, 0.145, 57), 'attn-text': oklch(0.48, 0.12, 55), 'attn-surface': tint('attn', 10), 'attn-border': tint('attn', 50), 'on-attn': oklch(0.1, 0.01, 85),
    ok: oklch(0.54, 0.11, 152), 'ok-text': oklch(0.45, 0.12, 152), 'ok-surface': tint('ok', 9),
    focus: oklch(0.46, 0.072, FOCUS_HUE), 'focus-text': oklch(0.44, 0.075, FOCUS_HUE),
    /* IDX-1259: deep steel blue #2f5d7c, the light accent (and focus). */
    'accent-solid': oklch(0.46, 0.072, FOCUS_HUE), 'accent-on': oklch(0.985, 0.004, 85), 'accent-surface': tint('accent-solid', 14),
    'accent-strong': oklch(0.36, 0.07, FOCUS_HUE),
    'accent-text': oklch(0.44, 0.075, FOCUS_HUE),
    /* Warm ink over any surface: hover 6.5%, pressed 9%, selected 13%: hover >= 1.06, selected >= 1.25 against the surface. */
    'overlay-hover': oklch(0.3, 0.02, NH, 0.065), 'overlay-pressed': oklch(0.3, 0.02, NH, 0.09), 'overlay-selected': oklch(0.3, 0.02, NH, 0.13),
  },
} as const;
/** The status roles that belong to a meaning (`MEANINGS` in meaning.ts maps each to its meaning). */
export type MeaningRole = keyof (typeof meaning)['dark'];
export const MEANING_ROLES = Object.keys(meaning.dark) as readonly MeaningRole[];

type Table = Omit<Record<ColorRole, string>, AliasedRole | MeaningRole>;
const light: Table = {
  /* Ivory paper. Deep enough (L .972) that a white card still steps ≥1.08:1 off it. IDX-1191: the sidebar is the lighter slab, the same step dark uses
     (window + .035, clamped to white): window .972 < sidebar = card = popover 1.0. A light popover is told from a card by its border and the `menu` shadow. */
  /* IDX-1259 foundations v2: three levels. Page (window, chat) warm off-white .97, panel (sidebar, right panel, settings nav) a step
     darker .94, raised (cards, composer, menus, dialogs) white with a hairline and the shadow. Each step >= 1.08:1 (tested). */
  background: n(0.97, 0.006), foreground: n(0.27, 0.0075), 'foreground-strong': n(0.2, 0.0075),
  card: n(1, 0), popover: n(1, 0),
  /* Graphite ink, like the icon tile; hover lifts a step. */
  primary: n(0.27, 0.0075), 'primary-foreground': n(0.985, 0.004),
  'primary-hover': n(0.36, 0.008),
  /* IDX-1175: pressed goes one step past hover in the same direction (about 20% toward the window; 10% would land on hover). */
  'primary-pressed': n(0.42, 0.008),
  secondary: n(0.3, 0.02, 0.045), muted: n(0.3, 0.02, 0.06), 'muted-foreground': n(0.425, 0.012),
  /* Ticket 1899: three levels of ink, the same step apart as in dark (secondary / third = 1.2). Third is the lightest that keeps 4.5:1 on a selected sidebar row (4.55). */
  'subtle-foreground': n(0.47, 0.012),
  /* IDX-1191 gap B: the composer placeholder only. Claude's #7c7c7c (L 0.586) is 3.44:1 on its own fill and 2.92:1 on our message slab, under the 4.5 body floor. Faintest step that still clears 4.5 after 8-bit paint. */
  'composer-placeholder': n(0.49, 0.012),
  /* Ticket 1899: 1.24:1 on the page, the step dark has. */
  message: n(0.9, 0.011),
  /* IDX-1259 r2: the message box is raised: white with a hairline and the composer shadow (your sent message keeps `message`). */
  composer: n(1, 0),
  border: n(0.87, 0.012), separator: n(0.3, 0.02, 0.07), 'muted-selected': n(0.36, 0.012), 'popover-border': n(0.87, 0.012), input: n(0.82, 0.013),
  /* IDX-588: the edge of a text field is the only cue that it is one (WCAG 1.4.11): 3:1 on the window, cards and the sidebar. */
  'field-border': n(0.62, 0.012),
  /* A text field under the pointer: one step darker than its resting edge. */
  'field-border-hover': n(0.46, 0.012),
  selection: oklch(0.62, 0.07, FOCUS_HUE, 0.24),
  sidebar: n(0.94, 0.006), 'sidebar-foreground': n(0.27, 0.0075), 'sidebar-muted-foreground': n(0.425, 0.012), 'sidebar-subtle-foreground': n(0.47, 0.012), 'sidebar-header-foreground': n(0.47, 0.012),
  'sidebar-border': n(0.87, 0.012),
  /* IDX-424 layer cues without hue: the hairline that ties a project's chats to it, the one folder colour. (The raised tab and the selected
     row are `overlay-selected` now: IDX-1170.) */
  'sidebar-guide': n(0.3, 0.02, 0.13), 'project-icon': n(0.5, 0.02),
  'scrollbar-thumb': n(0.82, 0.01), 'scrollbar-thumb-hover': n(0.7, 0.01),
  /* Idle is a grey dot: .56 clears 3:1 on the light sidebar and its selected row (.66 measured 2.63; spec .58 gave 2.98 on the selected row). */
  'status-idle': n(0.56, 0.01),
  /* Ink, not hue: a new reply is ink, running is grey (shape carries it). */
  'attn-running': n(0.66, 0.01),
  /* Ticket 1899: the code well is the raised surface, white like the message box: 1.09:1 on the page, the step dark has. A slab darker than the page
     disappears on the amber permission card (1.03:1). On a card or a menu the well keeps its hairline (`well-border`). */
  well: n(1, 0),
  ...onWellLight,
  backdrop: n(0.3, 0.02, 0.3),
  ...projectAccents(0.55, 0.13),
  ...cliAccents(0.55, 0.13),
  ...gitColours(0.45, 0.12),
  ...cliBrandOthers('light'),
  ...chartSeries(0.55, 0.13),
  ...contextSeries(0.56, 0.1),
  'context-other': n(0.6, 0.01),
};
const dark: Table = {
  /* Dark is the primary theme. IDX-1259 foundations v2 (DESIGN-V3): a calm near-neutral charcoal (hue 85 at chroma .003-.004, not the old
     warm brown). Three levels: page (window, chat), panel (sidebar, right panel, settings nav, lighter, as Claude's sidebar sits above its
     page), raised (cards, composer, dialogs; a hairline carries the edge). A menu or popover floats a step above raised so it still separates
     over a card. Each touching step is >= 1.08:1 and >= .035 L, which this deep needs about .04 L (V3's .205 / .24 measured 1.06).
     v5 ladder: sidebar .15 < window .1965 < card .2228 < well = popover = message box .2357 < message .2775 (no grain; painted = token; the
     sidebar is the desk; ticket 1899 lifted the well above the sheet and gave the bubble its own step). Not pure black.
     Measured look (21 Nov): values follow the measured reference (judgement/MEASURED-REFERENCE-2026-11-21.md): its greys are exactly
     neutral and its page sits at L .209, so the page lifts from .175 to .205 and every neutral drops to chroma .0015 (the warm cast read as
     mud on a large display). Secondary ink stays at .80: the 4.5:1 floor on a highlighted menu row (popover + selected wash) holds it there; the reference's .70 would fail it. */
  /* Design v4 "Layered" (21 Nov, design-v4/DESIGN-V4.md): the desk recedes, the work comes forward. The sidebar IS the desk (.15), each
     chat group and pane is a sheet (`background` .218) lifted on it by `shadow-sheet`; raised things step up again from the sheet:
     card .255 (fill only) < bubble .278 < composer .302 <= popover .305. The code well is recessed BELOW the sheet (.176). */
  /* Design v5 (21 Nov, design-v5/MOCK-CHAT.html, measured from the mock's hex): desk #0c0b0b (the sidebar, L .151), sheet #161514 (the window, .1965),
     raised #1c1b1a (cards, .2228), lifted #1f1e1d (popovers, the message box, the user bubble: .2357); ink #eceae6 / #a9a59e / #7d7972. Warm greys (hue 68-85),
     as in the owner's references. These take the roles of the v4 ladder; the steps are about .02 and .013 of lightness, as drawn in the mock. */
  background: V5.sheet, foreground: V5.ink, 'foreground-strong': n(0.99, DC),
  card: V5.raised, popover: V5.lifted,
  /* Warm off-white, like the icon's chat bubble; charcoal text; hover dims a step. */
  primary: n(0.92, 0.01), 'primary-foreground': n(0.2, 0.0075),
  'primary-hover': n(0.85, 0.01),
  'primary-pressed': n(0.78, 0.01),
  secondary: n(0.95, 0.01, 0.05), muted: n(0.95, 0.01, 0.07), 'muted-foreground': V5.ink2, 'subtle-foreground': V5.ink3,
  /* v4: secondary ink .74 (hierarchy .955 / .74); a selected or highlighted row lifts it to `muted-selected` (styles.css scopes the
     variable on [data-selected], [data-highlighted], [aria-selected]); the 4.5:1 floor is measured on that lifted ink. */
  'muted-selected': n(0.86, DC),
  /* IDX-1191 gap B: see the light table. Must clear 4.5:1 on the message slab. */
  'composer-placeholder': n(0.69, DC),
  message: V5.message,
  /* IDX-1259 r2: the message box is the raised level (a card) with a hairline and the composer shadow. */
  composer: V5.lifted,
  /* Hairlines are 12% white (10% measured 1.27:1 on the new window, under the 1.3 floor): `border` is for CONTROL boundaries only.
     v4: decorative rules (list rows, table rows in an answer, a scrolled header) use `separator` (7%); regions use gutters, no line. */
  border: n(0.97, 0.004, 0.12), separator: n(0.97, 0.004, 0.06), input: n(0.97, 0.004, 0.16),
  /* The rim of a floating surface (menu, popover, tooltip). The measured reference draws it at about 3% white and lets the shadow
     carry the edge; a full 12% hairline read as a bright frame. 6% stays visible over a code well and on the lifted popover. */
  'popover-border': n(0.97, 0.004, 0.12),
  'field-border': n(0.95, 0.01, 0.46),
  'field-border-hover': n(0.95, 0.01, 0.72),
  selection: oklch(0.62, 0.07, FOCUS_HUE, 0.38),
  sidebar: oklch(0.15, 0.0017, 17), 'sidebar-foreground': V5.ink, 'sidebar-muted-foreground': V5.ink2, 'sidebar-subtle-foreground': V5.ink3,
  /* The heading of a sidebar group. Ticket 1903: the third ink like its count and the times; a fourth grey made the headings quieter than the numbers beside them. */
  'sidebar-header-foreground': V5.ink3,
  'sidebar-border': n(0.97, 0.004, 0.12),
  'sidebar-guide': n(0.95, 0.01, 0.12), 'project-icon': n(0.72, 0.02),
  'scrollbar-thumb': n(1, 0, 0.12), 'scrollbar-thumb-hover': n(1, 0, 0.2),
  /* Idle dot must clear 3:1 on the lighter sidebar and its selected row (0.60 measured 2.98 on the selected row). */
  'status-idle': n(0.68, 0.01),
  'attn-running': n(0.6, 0.01),
  /* Ticket 1899: the code well is one quiet surface ABOVE the page (1.10:1), the same lifted grey as the message box. On a card or a menu, where the
     fill is about the same, the well keeps its hairline (`well-border`). */
  well: V5.lifted,
  ...onWellDark,
  /* Dims (not just blurs) what is behind a dialog, so the palette lifts off a mid-dark window. */
  backdrop: n(0.13, 0.005, 0.55),
  ...projectAccents(0.78, 0.15),
  ...cliAccents(0.78, 0.15),
  ...gitColours(0.78, 0.12),
  ...cliBrandOthers('dark'),
  ...chartSeries(0.76, 0.11),
  ...contextSeries(0.7, 0.08),
  'context-other': n(0.6, 0.01),
};

export const colors: Record<ThemeName, Record<ColorRole, string>> = {
  light: applyAliases({ ...light, ...meaning.light }) as Record<ColorRole, string>,
  dark: applyAliases({ ...dark, ...meaning.dark }) as Record<ColorRole, string>,
};

/** Native window background (desktop main, before the renderer paints): the page background as hex (Electron). */
export const windowBackground: { dark: string; light: string } = {
  dark: rgbaToHex(parseColor(colors.dark.background)),
  light: rgbaToHex(parseColor(colors.light.background)),
};

export const font = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  /** Named faces first. The generic family is last so a phone without those faces still draws code in a mono face. */
  mono: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, "Roboto Mono", "Droid Sans Mono", monospace',
} as const;

/**
 * [font-size, line-height]. IDX-1170 type scale (spec §3.3): eight desktop roles, then the old keys as aliases of them for one release.
 * Nothing under 12 px at any size (the Compact display size draws 12 px at 10.8; the Y lane scales captions with `--idx-zoom`).
 * - `caption` 12/16: times, counts, key hints, badges, the risk chip. Always tabular, never wraps.
 * - `meta` 13/18: a row's second line, column and table headers, descriptions (the most used size).
 * - `ui` 14/20: buttons, menu items, row titles, table cells, settings.
 * - `read` 16/24 (was 16/26; the measured reference sets its reading text on a 1.35-1.45 pitch, 26 read loose and gappy; 24 is 1.5, the WCAG 1.4.12 line height): conversation text (answers, the user bubble, the message box), one size so you write at the size you read.
 * - IDX-1259: `title-card` 17/24 (600), `title-section` 20/28 (600), `title-page` 28/34 (600, -0.015em), `stat` 22/28 (600, tabular): the titles and the big number.
 * - `code` 13/20 and `code-inline` 13/18: mono.
 * Old keys (same values, kept so a size class still resolves; `TYPE_ALIASES` names the target): `3xs`, `2xs` = caption, `xs` = meta, `sm` = ui,
 * `prose`, `prompt` = read, `base` 16/24, `lg` 18/26, `xl` 22/30.
 */
export const text = {
  caption: ['12px', '16px'],
  meta: ['13px', '18px'],
  ui: ['14px', '20px'],
  read: ['16px', '24px'],
  'title-card': ['17px', '24px'],
  'title-section': ['20px', '28px'],
  'title-page': ['28px', '34px'],
  stat: ['22px', '28px'],
  /* The h1 of an answer (IDX-1173; IDX-1259 22/30 so it stays above the 20 section title); h4 and below are `read` at 600. */
  'md-h1': ['22px', '30px'],
  /* Ticket 1899: h2 and h3 step by size too (they were body text in bold), under the h1 and over the 16 px body. styles.css adds the window's type step. */
  'md-h2': ['19px', '26px'],
  'md-h3': ['17px', '24px'],
  /* Old keys. */
  '3xs': ['12px', '16px'],
  '2xs': ['12px', '16px'],
  xs: ['13px', '18px'],
  'code-inline': ['13px', '18px'],
  code: ['13px', '20px'],
  sm: ['14px', '20px'],
  prompt: ['16px', '24px'],
  prose: ['16px', '24px'],
  base: ['16px', '24px'],
  lg: ['18px', '26px'],
  xl: ['22px', '30px'],
} as const satisfies Record<string, readonly [string, string]>;

/** Old `text` key -> the role that replaces it (lane Y moves components over, then deletes the old key). */
export const TYPE_ALIASES = {
  '3xs': 'caption', '2xs': 'caption', xs: 'meta', sm: 'ui', prose: 'read', prompt: 'read', base: 'title-card', lg: 'title-section', xl: 'title-page',
} as const satisfies Partial<Record<keyof typeof text, keyof typeof text>>;

/**
 * The desktop type roles with everything that makes a role (spec §3.3): size and line from `text`, weight, tracking, numerals, wrapping.
 * Lane Y's usage tests read this table; the CSS utilities in styles.css are built from it.
 */
export const typeRoles = {
  'title-page': { text: 'title-page', weight: '600', tracking: '-0.015em', numerals: 'proportional', wrap: 'one line, ellipsis' },
  'title-section': { text: 'title-section', weight: '600', tracking: '0', numerals: 'proportional', wrap: 'max 2 lines' },
  'title-card': { text: 'title-card', weight: '600', tracking: '0', numerals: 'proportional', wrap: 'max 3 lines (Inbox row: 1 line + ellipsis)' },
  read: { text: 'read', weight: '400', tracking: '0', numerals: 'proportional', wrap: 'wraps, measure 68ch' },
  ui: { text: 'ui', weight: '400', tracking: '0', numerals: 'tabular', wrap: 'rows: 1 line + ellipsis' },
  meta: { text: 'meta', weight: '400', tracking: '0', numerals: 'tabular', wrap: '1 line + ellipsis; descriptions max 2 lines' },
  caption: { text: 'caption', weight: '500', tracking: '0.01em', numerals: 'tabular', wrap: 'never wraps' },
  code: { text: 'code', weight: '400', tracking: '0', numerals: 'tabular', wrap: 'blocks scroll' },
  stat: { text: 'stat', weight: '600', tracking: '-0.01em', numerals: 'tabular', wrap: 'one line' },
  /* IDX-1173: a button / a header cell are the UI and meta steps at 500; the answer headings step down h1 > h2 > h3 by size, then by weight. */
  button: { text: 'ui', weight: '500', tracking: '0', numerals: 'tabular', wrap: 'one line' },
  header: { text: 'meta', weight: '500', tracking: '0', numerals: 'tabular', wrap: '1 line + ellipsis' },
  'md-h1': { text: 'md-h1', weight: '600', tracking: '0', numerals: 'proportional', wrap: 'wraps' },
  'md-h2': { text: 'md-h2', weight: '600', tracking: '0', numerals: 'proportional', wrap: 'wraps' },
  'md-h3': { text: 'md-h3', weight: '600', tracking: '0', numerals: 'proportional', wrap: 'wraps' },
  'md-h4': { text: 'read', weight: '600', tracking: '0', numerals: 'proportional', wrap: 'wraps' },
} as const satisfies Record<string, { text: keyof typeof text; weight: '400' | '500' | '600'; tracking: string; numerals: 'tabular' | 'proportional'; wrap: string }>;

/**
 * IDX-1156 title ladder (UI review 10 Nov 2026, problem 5), moved to the type roles by IDX-1170: a page, a section and a card are never set at
 * body size. Components use the `page-title`, `section-title` and `card-title` utilities (styles.css), which read these vars; nothing sets a
 * title size or weight by hand. Section is 17 (was 18), card keeps 16 with a 22 line.
 */
export const titles = {
  page: { text: 'title-page', weight: '600' },
  section: { text: 'title-section', weight: '600' },
  /* IDX-1259 (DESIGN-V3): a card title is the title-card role, 17/24 600 (IDX-1183 had it at 14/500, so nothing led). */
  card: { text: 'title-card', weight: '600' },
} as const satisfies Record<string, { text: keyof typeof text; weight: '400' | '500' | '600' | '700' }>;

/**
 * IDX-743: the native iPhone app's type, Apple's default (Large) Dynamic Type sizes for the iOS text styles in the SF system font
 * ([size, line height], points). React Native scales them with the iPhone's text size setting up to `maxFontScale`.
 * `button` is the iOS large button height.
 */
export const ios = {
  /**
   * Round 2 (4 Nov): nothing under 13 pt. `caption` (badges, tab labels) was 12; it is now the footnote size with a tighter line,
   * `code` is 13 so a 40-character command line fits a small iPhone.
   */
  text: {
    largeTitle: ['34px', '41px'], title: ['28px', '34px'], title3: ['20px', '25px'], headline: ['17px', '22px'], body: ['17px', '22px'],
    prose: ['17px', '25px'],
    subhead: ['15px', '20px'], footnote: ['13px', '18px'], caption: ['13px', '16px'], code: ['13px', '19px'],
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
  /**
   * Motion (ms). `fast` presses and toggles, `base` sheets and screen pushes, `slow` the hold-to-allow fill on a serious request.
   * With Reduce Motion on, slides become cross-fades of `fast` length and nothing moves sideways.
   */
} as const satisfies {
  text: Record<string, readonly [string, string]>; weight: Record<string, '400' | '500' | '600' | '700'>; mono: string; maxFontScale: number; chromeFontScale: number; codeFontScale: number; button: string; tintAlpha: number;
};

/**
 * IDX-1175 (polish P0, POLISH-SPEC R4): ONE radius scale. xs 4 (inline code, kbd, small labels), sm 6 (chips, tags), md 8 (controls, rows, menu items,
 * output boxes), lg 12 (cards, code blocks, composer, menus, toasts, tables), xl 16 (dialogs, palette, bubble), full (pills, round buttons, switches).
 * Nested: inner = outer minus padding. `2xl`, `3xl` and `code` are legacy aliases: `code` is `lg`; `2xl` / `3xl` stay at their old size ONLY for the phone
 * web app (apps/phone/src/styles.css) until polish lane P5 moves it; the desktop renderer uses none of them (scripts/lint/spacing-radius.mjs).
 */

/**
 * IDX-1173: the phone's type roles (spec §3.3), the same roles as the desktop with the phone's values. The phone web app's CSS and the native
 * app's `TYPE` both name `step` from `ios.text`, so one table says what each role is on a phone. Weights are 400, 500, 600, and 700 only on the
 * large title (the iOS convention; the phone web's large title is the 28 `title` step, the native root tabs use 34 `largeTitle`). `numerals` is tabular for every role that carries a number; reading text stays proportional.
 */
export const phoneType = {
  'large-title': { step: 'title', weight: '700', numerals: 'proportional' },
  'screen-title': { step: 'headline', weight: '600', numerals: 'proportional' },
  section: { step: 'subhead', weight: '600', numerals: 'proportional' },
  'row-title': { step: 'body', weight: '400', numerals: 'proportional' },
  'row-title-unread': { step: 'body', weight: '600', numerals: 'proportional' },
  body: { step: 'prose', weight: '400', numerals: 'proportional' },
  meta: { step: 'subhead', weight: '400', numerals: 'tabular' },
  caption: { step: 'caption', weight: '600', numerals: 'tabular' },
  code: { step: 'code', weight: '400', numerals: 'tabular' },
  button: { step: 'body', weight: '600', numerals: 'tabular' },
} as const satisfies Record<string, { step: keyof typeof ios.text; weight: '400' | '500' | '600' | '700'; numerals: 'tabular' | 'proportional' }>;

export const radius = {
  /* IDX-1259 r2: `dialog` 14 (dialogs, the settings box); xl 16 is the composer and the message bubble. */
  sm: '6px', md: '8px', lg: '12px', dialog: '14px', sheet: '14px', xl: '16px', full: '9999px',
} as const;

export const size = {
  spacing: '4px',
  /** Separator / outline width, focus ring width and its offset. */
  hairline: '1px', 'focus-ring': '2px', 'focus-offset': '2px',
  topbar: '44px', 'chat-header': '46px', 'group-header': '40px', 'details-col': '400px', 'result-chip': '34px', 'bar-thin': '3px', 'traffic-inset': '80px',
  sidebar: '268px', 'sidebar-min': '200px', 'session-card': '78px', 'row-slim': '32px',
  /* IDX-1183: ONE set of control heights, 28 (sm) and 32 (md). `control-xs` keeps its name so every `h-control-xs` still resolves, but it IS 28 now (the review measured 22, 24, 26 and 30 beside 28 and 32 on every screen). A chip is 20 (`chip`), a key cap 16 or 20 (`kbd-sm`, `kbd`). */
  control: '32px', 'control-sm': '28px', 'control-xs': '28px', input: '32px', 'input-sm': '28px', chip: '20px',
  /** One indent step of a tree (sidebar chats under a project, files under a folder). */
  'tree-indent': '24px',
  /** IDX-1757 sidebar gaps, all on the 4 px step: heading to its first row, below an open project's block, above a shelf's rule (8 below it). */
  'sidebar-gap-head': '4px', 'sidebar-gap-group': '12px', 'sidebar-gap-shelf': '16px', 'sidebar-gap-shelf-in': '8px',
  /** IDX-1757 the sidebar's two right columns: R1 (time, count, key; the menu on hover) and R2 (a quiet mark; the second action on hover), 4 px apart. */
  'sidebar-r1': '28px', 'sidebar-r2': '16px', 'sidebar-r-gap': '4px',
  'menu-item': '32px', 'menu-min': '200px', badge: '20px', pill: '20px', kbd: '20px', 'kbd-sm': '16px',
  /** IDX-638: the one On/Off switch (every boolean setting): track and thumb; the hit target is the control-xs row around it. */
  'switch-w': '36px', 'switch-h': '24px', 'switch-thumb': '20px',
  icon: '16px', 'icon-sm': '14px', 'icon-status': '12px', 'icon-lg': '20px',
  /** Design v5: the state dot at the end of a sidebar chat row (needs you, failed): 7 px, between the 6 px roll-up dot and the 12 px status box. */
  'dot-state': '7px',
  /** Design v5: the count on the sidebar bell (15 px) and the width of the popover it opens (372 px). */
  'badge-count': '15px', 'bell-popover': '372px',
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
   * IDX-926, IDX-1219: the longest line of answer prose (paragraphs, lists, headings, quotes), in em of the answer text so it grows
   * with the type and not with the window: 41em is about 85 characters at every size (75 to 90 reads best). A wide reading column keeps
   * its width for what needs it (code, tables, diffs, step cards, the message box).
   */
  'prose-measure': '41em',
  /**
   * IDX-1191: the one reading measure (the floor; a window past 1280 px widens it, `useReadingFrame`, and the lab shows this floor). Prose, tables and code share one left and right edge, 680 px of content (Claude's chat column
   * measured about 655 pt; 720 was wide of that). A column narrower than that fills it. Never narrower than 600 where the window allows.
   * Styles alias it as `--chat-measure`, the variable the message box is sized from.
   */
  'chat-measure': '680px',
  /** Ticket 1161: the widest a table or code block grows past the prose measure (same left edge, to the right), as far as its content needs. */
  'chat-wide-block': '1100px',
  chat: '736px', 'chat-share': '62cqw', 'chat-max': '960px', 'chat-wide': '1152px', 'chat-auto-max': '1152px', gutter: '20px', 'prose-gap': '12px',
  /**
   * Transcript rhythm (IDX-27): `transcript` is the one gap between rows (turns, work folds, cards); `block-gap` above and below code
   * blocks and cards inside an answer; the user bubble tops out at `bubble-max` of the reading width; attachments in
   * a bubble are `attachment` thumbnails with the name capped at `attachment-name-max`; the preview fits `lightbox-*`.
   * IDX-152: an image Claude sent shows as a thumbnail up to `sent-thumb` on its longer side.
   */
  transcript: '24px', 'block-gap': '16px', 'bubble-max': '78%', 'details-tab': '240px', 'attachment-name-max': '160px', 'attachment-max': '96px', 'sent-thumb': '160px',
  'lightbox-w': '90vw', 'lightbox-h': '80vh',
  /** IDX-263-266 file previews in Details: the HTML frame's least height, a CSV cell's widest text, a notebook image output's tallest. */
  'checker': '16px', 'details-frame': '420px', 'details-cell': '280px', 'details-output': '320px',
  /** IDX-926: the right panel folded to its tab icons while its tab has nothing for this chat. */
  'panel-rail': '44px',
  /**
   * Ticket 2026 (the new look, one desk and one sheet; drawn lane by lane): the sheet's one header and the bar over it that says the chat's
   * state, the pill's height, the left edge of all text in a chat column (boxes and cards stand at 0), and how far a chat sits in under its project.
   */
  'sheet-header': '56px', 'state-bar': '3px', 'state-pill': '24px', 'text-edge': '17px', 'chat-indent': '16px', 'project-gap': '8px',
  /** IDX-1259: the risk stripe on the left edge of an approval, question or form card, and the tallest a command well grows before it scrolls. */
  'risk-stripe': '3px', 'code-well-max': '240px',
  panel: '540px', 'panel-min': '320px', 'rewind-panel': '480px', /** ticket 1778: the Files tree's default width, and the least and most the divider allows (FILES_PANEL.tree holds the same numbers). */
  'file-tree': '288px', 'file-tree-min': '180px', 'file-tree-max': '560px',
  /**
   * IDX-65 Browser panel: device W/H fields, the console drawer, the start page column, a tab title's cap. IDX-631: a tab never
   * shrinks below `browser-tab-min` (its title stays readable; tabs that do not fit go to "N more", by measured width). The minimum
   * is the tab in front's padding, icon, gaps and close button plus a 64 px name, so its title is never squeezed under that.
   */
  'device-dim': '64px', 'console-drawer': '200px', 'browser-start': '560px', 'browser-tab-max': '220px', 'browser-tab-min': '122px', 'address-tag': '96px',
  /** IDX-657: the All tabs picker (search + list of every Browser tab). */
  'tab-picker': '400px',
  /** Transcript find bar (⌘F): the query field and the "n of m" counter. */
  'find-input': '200px', 'find-count': '72px',
  /** IDX-1207: the chat title in the header never collapses: it keeps room for about 12 characters (the marks after it give way first); the project strip keeps its "N more" button. */
  'header-title-min': '120px', 'project-strip-min': '96px',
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
  /** IDX-1327: ⌘K is wide enough to read a line of a message: 60% of the window, at most 880 (it was a fixed 560 at every window size). */
  palette: 'min(760px, calc(100vw - 48px))', /** ticket 2043: the All chats page's one column. */ 'all-chats': '960px', dialog: '480px', /** IDX-792: the Guide reads as a page, not a 480 px card. */ 'dialog-wide': '720px', /** IDX-82: a menu with descriptions wraps them past this width. */ 'menu-max': '360px', 'chat-menu': '264px', /** A toast's max width (ticket 1899: it fits in the free space beside the reading column at 1440). */ toast: '320px', 'tooltip-max': '280px',
  /** IDX-792: Settings stays a readable column on a 4K window. IDX-1165: one column at every window size; IDX-1183 r2: 760, kept after a 760 vs 880 comparison (LAYOUT.settingsColumnWidth). */
  'settings-column': '760px',
  /** IDX-1259: a page's empty state (text beside a small example of the page in use). */
  'empty-showcase': '1120px',
  /** Settings' section list, where the sidebar is. */
  'settings-nav': '213px',
  /** Floor for the model menu. It grows with its longest line up to `model-menu-max`, so one item does not wrap. */
  'model-menu': '200px',
  /** IDX-1370: wide enough to show a long local model name whole on a big screen (still never past the window: the menu caps itself to the room) (`org/name-GGUF:Q5_K_M`); a longer one is cut in the middle, its tag kept. */
  'model-menu-max': '720px',
  /** Change 25: an Appearance theme picture. */
  swatch: '120px',
  'swatch-h': '72px',
  /** IDX-62: the Running tray (background tasks and subagents of a chat). */
  tray: '380px', 'tray-list-max': '360px',
  scrollbar: '6px',
  /** One-line floor of the message field. The surface sizes to its content; it does not reserve `composer-slab`. */
  'composer-min': '24px',
  /** IDX-1191: tallest resting field-plus-tools row. A min-height of this (or more) opens a dead band above the tools. */
  'composer-slab': '72px',
  'composer-max': '320px', attachment: '44px',
  'empty-tile': '36px', 'palette-top': 'clamp(48px, 10.7vh, 200px)', 'dialog-top': 'clamp(48px, 14vh, 200px)',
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
  'meter-label': '112px', 'meter-bar-min': '48px', 'meter-pct': '96px', 'meter-reset': '120px',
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
/** `wide`: the sidebar docks. `huge` (IDX-1259): a large display (a 4K screen's window, 2000 CSS px and up); dialogs may grow there. */
export const breakpoints = { wide: 900, huge: 2000 } as const;

/**
 * Ticket 2026: the sidebar's own width by window width (CSS px, after Display size), widest last, until the person drags it: their width always wins.
 * Measured on the drawings with 6 projects and 17 chats: whole titles need this much.
 */
export const sidebarWidths = [{ from: 0, width: 256 }, { from: 1100, width: 320 }, { from: 1440, width: 360 }, { from: 2200, width: 420 }, { from: 2900, width: 460 }] as const;

/**
 * Numeric layout values used by positioning code (px). `floatTopInset` keeps floating layers (menus, tooltips,
 * dialogs) below the top bar: the macOS window buttons draw over that strip and it is a window-drag area, so a menu
 * row there would be hidden or unclickable (IDX-82). It is the `topbar` height.
 */
export const layout = { floatOffset: 6, menuFromButton: 8, viewportMargin: 8, floatTopInset: Number.parseInt(size.topbar, 10) } as const;

/**
 * The ONE set of movement, used by the Mac and the iPhone (ticket 2016). Times in ms, curves as cubic-bezier control points.
 * Three times by how big the thing is, three curves by what it is doing. Nothing else is timed, except loops and the attention flash.
 */
export const movement = {
  /** Answer to a press or hover, a tooltip, anything small leaving. */
  quick: 120,
  /** Something small arrives or a list closes up: a menu, row, message, card. */
  base: 160,
  /** A large surface travels: panel, sidebar, drawer, sheet. */
  slow: 220,
  /** How far something arriving travels (px on the Mac, pt on the iPhone). */
  rise: 4,
  /** Arriving: fast start, long soft stop. */
  arrive: [0.2, 0.8, 0.2, 1],
  /** Leaving. */
  leave: [0.4, 0, 1, 1],
  /** Already on screen and moving to a new place. */
  move: [0.4, 0, 0.2, 1],
} as const;
const ms = (n: number) => `${n}ms` as const;
const curve = (p: readonly [number, number, number, number]) => `cubic-bezier(${p.join(', ')})`;

/**
 * Motion (IDX-61). Calm and quick, never bouncy: every curve stays inside 0..1 (no overshoot), and only opacity and
 * transform animate (never width/height/top/flex: the layout snaps once, the content eases in).
 *
 * Durations, by what moves:
 * - `instant` 0ms: a cut. Reduced motion uses it where a transform must not travel. A fade never uses it (a 0ms fade pops).
 * - `quick` 120ms: the same length as `fast`. Hover, press fill, tab content, the streaming caret.
 * - `fast` 120ms: state changes in place. Hover/press colour, row reveal, tooltips, chevrons, every exit.
 * - `base` 160ms: small floating layers entering. Menus, popovers, ⌘K, dialogs, toasts, the update pill (fade + scale from 0.98).
 * - `list` 160ms: a list changes. A row or message arrives, rows reorder, streamed text fades in.
 * - `slow` 220ms: big surfaces entering. Right panel, terminal drawer, sidebar fold, pop-out placeholders.
 * The numbers come from `movement` above.
 * - `exit` 120ms: anything leaving is quicker than it came (the eye already knows what it was).
 * - `enter-delay` 60ms: a control that arrives beside a moving surface waits this long, so the surface leaves first.
 * - `attention` 1200ms: a one-shot "look here" (a waiting chat's edge flash, a found setting's tint). The hold-to-allow
 *   fill uses this same length (`SERIOUS_APPROVAL.holdMs`). Nothing else is that slow except the loops.
 * Desktop has no press scale: a pressed control is a fill step (`overlay-pressed`), never a size or opacity change (IDX-1181).
 * Curves (see `ease`): `enter` (and `out`) for things arriving, `exit` (and `in`) for leaving, `standard` for in-place
 * state, `drawer` for surfaces sliding from an edge. Distances: `rise` is how far a message/toast travels, `shift` a panel or drawer.
 * `stream-fade` is opacity only (a streaming reply's new block), so streamed text never moves.
 */
export const motion = {
  instant: '0ms', quick: ms(movement.quick),
  fast: ms(movement.quick), base: ms(movement.base), list: ms(movement.base), slow: ms(movement.slow), exit: ms(movement.quick), 'stream-fade': ms(movement.base), panel: ms(movement.slow), attention: '1200ms', 'enter-delay': '60ms',
  'popup-scale': '0.98', rise: `${movement.rise}px`, shift: '12px',
  'pulse-period': '2000ms', 'skeleton-period': '2400ms',
  // IDX-651: the one loader (ui/Loader.tsx). `loader-period` is one smooth, linear turn; `loader-breathe` is the slow opacity breath a still
  // loader uses (sidebar rows, and every loader under reduced motion). Stepped timing (`steps()`) was dropped: a mark that jumps a sixth of a
  // turn and then holds for a third of a second reads as stuck (measured: 667 ms holds at the loop seam, live:loaders).
  'loader-period': '1100ms', 'loader-breathe': '1800ms', 'loader-list': '2400ms',
  // IDX-1339: a hover-revealed control waits this long after the pointer leaves before it fades (`fast`), so a pointer on its way to it, or a
  // slip over a gap, does not hide it. It shows at once (no enter delay).
  'reveal-leave': '120ms',
} as const;

/**
 * IDX-1339: the one z-order scale. Every z-index in the renderer is a `layer-*` utility (styles.css) reading `--idx-layer-*`; a literal
 * (`z-10`, `z-[5]`, `zIndex: 3`, `z-index: 2`) fails `apps/renderer/src/ui/revealGuard.test.ts`. Lowest to highest:
 * - inside one positioned box: `behind` (a grain under its content), `base`, `raised` / `raised-top` (a sticky table column and its corner),
 *   `sticky` (sticky headers, a bar laid over its own block: code header, answer actions);
 * - over the page, still inside its pane: `float` (find bars, resize handles, the prompt rail), `popup` (a popup anchored in its box: the composer's
 *   `/` and `@` menus, a link's open icon, drop hints, a closing panel), `overlay` (drop zones, the sidebar drawer, the drag line);
 * - portalled to the window (ui/Portal): `dialog`, `menu` (menus and popovers, above a dialog that opened them), `toast` (toasts and status
 *   notices), `tooltip` (above all of those), `veil` (the boot veil and the window drop target cover everything).
 */
export const layer = {
  behind: -1, base: 0, raised: 1, 'raised-top': 2, sticky: 10, float: 20, popup: 30, overlay: 40, dialog: 50, menu: 60, toast: 70, tooltip: 80, veil: 90,
} as const;

/** Every curve's y control points sit in 0..1: no spring, no overshoot (tested). */
const arrive = curve(movement.arrive);
const leave = curve(movement.leave);
export const ease = {
  standard: curve(movement.move),
  /** Arriving. `enter` is the same curve; kept so `--ease-out` stays valid. */
  out: arrive,
  /** Leaving. `exit` is the same curve; kept so `--ease-in` stays valid. */
  in: leave,
  enter: arrive,
  exit: leave,
  /** Surfaces sliding from an edge use the one arriving curve (design v3: a single ease-out). Kept as a name for its call sites. */
  drawer: arrive,
} as const;

export const effect = {
  'grain-opacity': '0',
  'grain-size': '256px',
  /* Design v4: .64 -> .60 so a held control stays clearly dimmer than live secondary ink (.74) and above 3:1 (light 3.99). */
  'disabled-opacity': '0.60',
  /* ticket 1557: a control that is always there but quiet until its row is active (the per-project New chat mark). Live ink at rest, just under the held-control .60 so it reads quiet but is never mistaken for disabled by its tooltip and hover. */
  'faint-opacity': '0.55',
  /** ticket 1777: file-type and folder icons keep their own hues, a little calmer so a long tree stays quiet in dark and light. One pair, used by ui/FileIcon.tsx only. */
  'file-icon-saturate': '0.85',
  'file-icon-opacity': '0.92',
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
 * What the \`surface-grain\` tile adds to a surface. IDX-1183: nothing. At 3.5% the noise lifted the dark sidebar about six levels
 * (#0e0d0b painted as #11100f, 1.06:1 against the window) and, because the sticky Needs-you group repaints the plain colour without it,
 * drew a third fill. The grain opacity is 0, so a painted surface is its token. Kept so contrast pairs and the class still resolve.
 */
export const GRAIN_EFFECTIVE = 'rgb(185 185 185 / 0)';

/**
 * IDX-1183 (direction 1.3): shadows exist only on things that float, one recipe each: `menu` (menus, popovers, selects, tooltips, toasts, the palette) and
 * `dialog` (dialogs, sheets, overlay panels). No in-flow shadow (the old `xs` and `composer`), no inner shadow or top-edge highlight (`control-highlight`,
 * the dialog's inset line), no 1 px ring in the shadow (the menu's border token is its edge).
 */
/**
 * Design v4: `sheet` lifts a chat group or a pane off the desk (a 1 px top highlight, a faint rim, a long soft drop: no border);
 * `sheet-focus` is the focused group or pane. The composer is the one bordered object in a sheet and carries the deepest in-page lift.
 */
export const shadow: Record<ThemeName, Record<'menu' | 'dialog' | 'composer' | 'sheet' | 'sheet-focus', string>> = {
  light: {
    menu: '0 8px 24px rgb(40 30 10 / 0.12), 0 2px 6px rgb(40 30 10 / 0.08)',
    dialog: '0 24px 64px -24px rgb(40 30 10 / 0.35)',
    /* The ONE in-page shadow: the message box. Ticket 1899: contact only, no wide halo. */
    composer: '0 1px 2px rgb(30 25 15 / 0.07)',
    sheet: '0 0 0 1px rgb(30 25 15 / 0.06), 0 1px 2px rgb(30 25 15 / 0.05), 0 12px 32px -20px rgb(30 25 15 / 0.2)',
    'sheet-focus': '0 0 0 1px rgb(30 25 15 / 0.09), 0 2px 4px rgb(30 25 15 / 0.06), 0 16px 40px -20px rgb(30 25 15 / 0.26)',
  },
  dark: {
    menu: '0 1px 0 rgb(255 255 255 / 0.06) inset, 0 20px 48px -10px rgb(0 0 0 / 0.7), 0 2px 8px rgb(0 0 0 / 0.35)',
    dialog: '0 24px 72px -20px rgb(0 0 0 / 0.7)',
    /* Ticket 1899: none in dark; a blurred black shadow painted a dark band under the box. The fill and the hairline carry it. */
    composer: '0 0 0 0 rgb(0 0 0 / 0)',
    sheet: '0 0 0 0 rgb(0 0 0 / 0)',
    'sheet-focus': '0 0 0 0 rgb(0 0 0 / 0)',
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
    /* IDX-1191: yellow steps from .54 to .53 so it still clears 4.5:1 on the .96 well. */
    black: n(0.27, 0.0075), red: oklch(0.52, 0.18, 22), green: oklch(0.5, 0.13, 150), yellow: oklch(0.53, 0.11, 105),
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
