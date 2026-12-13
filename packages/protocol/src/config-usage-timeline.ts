import { SHORTCUTS } from './config.js';
import type { SettingsEntryId } from './config-settings-homes.js';
import { SETTINGS_PAGES, settingsPath } from './config-settings-look.js';

/**
 * ticket 540: "How I use <product>". A local-only look at the person's own use of the app: which features they use, when they are
 * active, and where they hit hurdles or flowed. Behind Settings > Chats > Beta features > Usage timeline (Off). Reads the usage ledger's feature
 * events (ticket 496) and the time ledger's spans (ticket 732); nothing is sent anywhere. Every word and limit lives here.
 */

export type FeatureGroup = 'panel' | 'menu' | 'shortcut' | 'settings';
export interface FeatureRow { readonly id: string; readonly group: FeatureGroup; readonly label: string }

/** Stable ids: never renamed, never reused (an id is the key of saved events). Panels and Settings pages are listed by hand. */
const PANELS: readonly FeatureRow[] = [
  { id: 'panel.files', group: 'panel', label: 'Files panel' },
  { id: 'panel.browser', group: 'panel', label: 'Browser panel' },
  { id: 'panel.diff', group: 'panel', label: 'Diff panel' },
  { id: 'panel.terminal', group: 'panel', label: 'Shell panel' },
  { id: 'panel.details', group: 'panel', label: 'Details panel' },
  { id: 'panel.info', group: 'panel', label: 'Chat details panel' },
  { id: 'palette.open', group: 'menu', label: 'Command palette' },
  { id: 'page.projects', group: 'menu', label: 'Projects page' },
  { id: 'page.home', group: 'menu', label: 'Home' },
];

/** IDX-1441: the stored Settings pages and their names come from the one Settings list (`SETTINGS_PAGES`, config-settings-look.ts). */
const SETTINGS_PAGE_ROWS: readonly [string, string][] = (Object.keys(SETTINGS_PAGES) as SettingsEntryId[]).map((id) => [id, settingsPath(id).replace(/^Settings > /, '')]);

/** A shortcut's feature id: `shortcut.` + its SHORTCUTS id, kept inside the ledger's id pattern (lower case, `-` for anything else). */
export const shortcutFeatureId = (id: string): string => `shortcut.${id.toLowerCase().replace(/[^a-z0-9.-]/g, '-')}`;
/** A native menu-bar command: `menu.` + its SHORTCUTS id (a chord pressed counts as the shortcut, a click in the menu bar as the menu). */
export const menuFeatureId = (id: string): string => `menu.${id.toLowerCase().replace(/[^a-z0-9.-]/g, '-')}`;
export const pageFeatureId = (view: string): string => `page.${view}`;
export const settingsFeatureId = (section: string): string => `settings.${section}`;
export const panelFeatureId = (tab: string): string => `panel.${tab}`;

export const USAGE_TIMELINE = {
  labId: 'usage.timeline',
  /** The registry: panels, menu items and pages by hand, shortcuts read from `SHORTCUTS` so a new shortcut joins by itself. */
  features: [
    ...PANELS,
    ...SETTINGS_PAGE_ROWS.map(([s, label]): FeatureRow => ({ id: settingsFeatureId(s), group: 'settings', label: `Settings > ${label}` })),
    ...SHORTCUTS.map((s): FeatureRow => ({ id: shortcutFeatureId(s.id), group: 'shortcut', label: s.label })),
    ...SHORTCUTS.filter((s) => 'menuLabel' in s).map((s): FeatureRow => ({ id: menuFeatureId(s.id), group: 'menu', label: `Menu bar: ${(s as { menuLabel?: string }).menuLabel ?? s.label}` })),
  ] as readonly FeatureRow[],
  groups: ['panel', 'menu', 'shortcut', 'settings'] as const,
  /** Coverage: Used = at least `usedMin` uses in the last `windowDays`; Rarely = 1 to `usedMin - 1`; Never opened = none since counting began. */
  coverage: { windowDays: 30, usedMin: 3 },
  /** Ranges the page offers (days). */
  ranges: [{ days: 7, label: 'Last 7 days' }, { days: 30, label: 'Last 30 days' }] as const,
  defaultDays: 7,
  maxDays: 90,
  dayMs: 86_400_000,
  /** The same feature id twice within this long is one use (a key and its menu command arrive together). */
  dedupeMs: 800,
  /** Heatmap: weekday x hour of the person's own active time. */
  heatmap: { hours: 24, weekdays: 7, minOpacity: 0.15 },
  /** Hurdles and wins, from spans that already exist (no new recording). */
  hurdles: {
    /** A wait on the person at least this long is a long wait. */
    longWaitMs: 10 * 60_000,
    /** An agent turn that ended in error and was started again in the same chat within this long is a retry. */
    retryWithinMs: 5 * 60_000,
    /** A turn at least this long that did not finish normally is a long stall. */
    stallMs: 30 * 60_000,
    /** Most examples listed per kind. */
    examples: 5,
  },
  wins: {
    /** A fast flow: the agent finished a turn between `minMs` and `maxMs` and nothing waited on the person during it. */
    minMs: 5_000,
    maxMs: 2 * 60_000,
    examples: 5,
  },
  copy: {
    /** The page's name takes the product name (a working name: never spelled in the copy). */
    section: (product: string) => `How I use ${product}`,
    blurb: 'Which parts of the app you use, when you are active, and where things got in the way. Counted on this Mac from what IDX already keeps. Nothing is sent anywhere.',
    countingSince: (day: string) => `Counting since ${day}`,
    notCountingYet: 'Counting starts when this switch is on. Nothing from before is guessed.',
    recordingOff: 'Recording is off (Settings > Data and about > Recorded activity), so nothing new is counted.',
    labOff: 'Turn on Settings > Chats > Beta features > Usage timeline to see this page.',
    heatmapTitle: 'When you are active',
    heatmapBlurb: 'Your own time in IDX (a window in front, with input), by weekday and hour.',
    heatmapNone: 'No active time measured in this range.',
    heatmapCell: (day: string, hour: number, min: number) => `${day} ${String(hour).padStart(2, '0')}:00, ${min} min`,
    weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const,
    rollupTitle: 'Where the time went',
    byProject: 'By project',
    byCli: 'By agent',
    bySurface: 'By part of the app',
    noProject: 'No project',
    unknownCli: 'Not recorded',
    youLabel: 'You',
    agentLabel: 'Agents',
    uses: (n: number) => (n === 1 ? '1 use' : `${n} uses`),
    coverageTitle: 'What you have used',
    coverageBlurb: (days: number, min: number) => `Used = ${min} or more times in the last ${days} days. Rarely = fewer. Never opened = not once since counting began.`,
    state: { used: 'Used', rarely: 'Rarely', never: 'Never opened' } as const,
    stateCount: (n: number) => `${n}`,
    groupLabel: { panel: 'Panels', menu: 'Pages and menus', shortcut: 'Shortcuts', settings: 'Settings pages' } as const,
    lastUsed: (when: string) => `last ${when}`,
    showNever: (n: number) => `Show ${n} never opened`,
    hideNever: 'Hide never opened',
    hurdlesTitle: 'Where it got in the way',
    winsTitle: 'Where it flowed',
    hurdleKind: {
      error: 'Reply ended in an error',
      retry: 'Started again after an error',
      stall: 'Ran a long time without finishing',
      longWait: 'Waited a long time on you',
    } as const,
    hurdleCount: (n: number) => (n === 1 ? '1 time' : `${n} times`),
    winLine: (n: number) => (n === 1 ? '1 quick reply, nothing waited on you' : `${n} quick replies, nothing waited on you`),
    noneHurdles: 'Nothing got in the way in this range.',
    noneWins: 'No quick replies in this range.',
    chatLabel: 'Chat',
    took: (t: string) => `took ${t}`,
    exampleAt: (when: string) => when,
    unknownChat: 'A chat that is no longer listed',
  },
} as const;
