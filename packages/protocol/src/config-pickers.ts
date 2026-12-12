/**
 * IDX-1707: the composer toolbar is the same for every harness: on the left "+" and Mode; on the right four picker words in one quiet
 * group, "Harness · Account · Model · Effort", each opening its own picker; then the mic and Send (or "Open in terminal"). The figures
 * (context used, plan left, week) sit in the folder row above the box. Words, limits and widths for all of it live here.
 * Its own file so parallel work on config.ts does not collide. Browser-safe: no node built-ins.
 */

/** The toolbar slots in order. Every harness shows every slot (a slot that cannot act there is dimmed with the reason, never left out). */
export const COMPOSER_SLOTS = ['plus', 'mode', 'harness', 'account', 'model', 'effort', 'mic', 'send'] as const;
export type ComposerSlot = (typeof COMPOSER_SLOTS)[number];

export const COMPOSER_PICKERS = {
  /** Composer row width (px) at or below which the four words merge into one chip and the figures into one meter (about a 760 px box). */
  mergeMaxPx: 732,
  /** Folder row width (px) below which the figures drop their words ("92% left · 2h 10m" stays, "context" and "Week" go to the hover). */
  shortFiguresMaxPx: 860,
  /** The Harness picker shows a search field from this many harnesses up. */
  harnessSearchFrom: 7,
  /** Harness rows listed before the rest fold into one "N more" row. */
  harnessShown: 5,
  /** Harnesses listed under Recent (from the chats used last). */
  recentMax: 2,
  /** Models the narrow panel lists before "Search models". */
  narrowModelRows: 5,
  /** Panel widths (px), each capped by the window. */
  widths: { harness: 300, account: 340, effort: 240, panel: 760 },
  copy: {
    group: 'Harness, account, model and effort',
    harness: 'Harness',
    account: 'Account',
    model: 'Model',
    effort: 'Effort',
    /** The accessible name of one word: "Harness: Claude". */
    wordAria: (what: string, value: string): string => `${what}: ${value}`,
    /** The narrow chip's accessible name. */
    merged: (summary: string): string => `Harness, account, model and effort: ${summary}`,
    searchHarness: 'Search harnesses',
    noHarnessMatch: 'No harness matches',
    pinned: 'Pinned',
    recent: 'Recent',
    others: 'Harnesses',
    more: (n: number, names: string): string => `${n} more: ${names}`,
    accounts: (n: number): string => (n === 1 ? '1 account' : `${n} accounts`),
    models: (n: number): string => (n === 1 ? '1 model' : `${n} models`),
    opensAs: 'Opens as',
    chat: 'Chat',
    terminal: 'Terminal',
    opensAsHint: 'Every harness can run as a chat or in its own terminal.',
    noTerminal: (cli: string): string => `${cli} cannot start in a terminal from here yet.`,
    terminalOnly: (cli: string): string => `${cli} opens in its own terminal.`,
    terminalNeedsProject: 'A terminal chat opens in a project. Pick a project first.',
    addHarness: 'Add a harness',
    thisChat: 'This chat',
    keepsHarness: 'A chat keeps its harness. To go on elsewhere, hand it off below.',
    handOff: 'Hand off',
    continueElsewhere: 'Continue in another harness…',
    continueHint: 'New chat with a summary of this one. This chat stays.',
    continueNothing: 'Send a message first: there is nothing to hand off yet.',
    moveAccount: 'Move to another account…',
    moveHint: 'Same conversation, same harness, another account. Asks first.',
    noOtherAccount: (cli: string): string => `${cli} has no other account here.`,
    accountsOf: (cli: string): string => `${cli} accounts`,
    switchingMoves: 'Switching moves this chat',
    addAccount: 'Add account',
    effortFor: (model: string): string => `Effort for ${model}`,
    effortDefault: 'Default',
    levelsFromModel: 'Levels come from the chosen model.',
    noEffort: 'This model has no effort setting.',
    searchModels: 'Search models',
    filterLabel: 'Show models',
    filterAll: 'All',
    filterStarred: 'Starred',
    filterLocal: 'Local',
    /** The dimmed plus and mic of a box that opens a terminal (the terminal takes files and voice itself). */
    inTerminal: 'Type, paste and attach in the terminal once it opens.',
    openInTerminal: 'Open in terminal',
  },
  figures: {
    label: 'Context and limits',
    context: (pct: number): string => `${pct}% context`,
    contextShort: (pct: number): string => `${pct}%`,
    contextHover: (pct: number): string => `${pct}% of the context window used`,
    plan: (left: number, reset: string | undefined): string => `${left}% left${reset ? ` · ${reset}` : ''}`,
    planShort: (left: number, reset: string | undefined): string => `${left}%${reset ? ` · ${reset}` : ''}`,
    planHover: (left: number, reset: string | undefined): string => `${left}% of the plan window left${reset ? `, resets in ${reset}` : ''}`,
    planReached: (reset: string | undefined): string => `Limit reached${reset ? ` · ${reset}` : ''}`,
    week: (used: number, left: string | undefined): string => `Week ${used}%${left ? ` · ${left} left` : ''}`,
    weekShort: (used: number, left: string | undefined): string => `${used}%${left ? ` · ${left} left` : ''}`,
    weekHover: (used: number, left: string | undefined): string => `${used}% of this week's limit used${left ? `, ${left} until it resets` : ''}`,
    /** A figure the harness did not report: named, dimmed, never 0. */
    notReported: (what: string, cli: string): string => `${what}: not reported by ${cli}`,
    notReadYet: (what: string): string => `${what}: not read yet`,
    billedPerToken: 'Billed per token',
    what: { context: 'Context', plan: 'Plan', week: 'Week' },
    cardRows: { context: 'Context used', plan: 'Plan left', week: 'Week' },
    meterAria: (summary: string): string => `Context and limits: ${summary}`,
  },
} as const;
