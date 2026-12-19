/**
 * IDX-1707: the composer toolbar is the same for every harness: on the left "+" and Mode; on the right four picker words in one quiet
 * group, "Harness · Account · Model · Effort", each opening its own picker; then the mic and Send (or "Open in terminal"). The figures
 * (context used, plan left, week) sit in the folder row above the box. Words, limits and widths for all of it live here.
 * Its own file so parallel work on config.ts does not collide. Browser-safe: no node built-ins.
 */

/** The toolbar slots in order. Every harness shows every slot (a slot that cannot act there is dimmed with the reason, never left out). */
/** USD for a per-million price: two decimals, three below a cent-ish ($0.165 stays $0.165). */
const money = (n: number): string => (Math.round(n * 100) / 100 === n ? n.toFixed(2) : String(Math.round(n * 1000) / 1000));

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
    group: 'Agent, account, model and effort',
    harness: 'Agent',
    account: 'Account',
    model: 'Model',
    effort: 'Effort',
    /** The accessible name of one word: "Agent: Claude". */
    wordAria: (what: string, value: string): string => `${what}: ${value}`,
    /** The narrow chip's accessible name. */
    merged: (summary: string): string => `Agent, account, model and effort: ${summary}`,
    searchHarness: 'Search agents',
    noHarnessMatch: 'No agent matches',
    pinned: 'Pinned',
    recent: 'Recent',
    others: 'Agents',
    more: (n: number, names: string): string => `${n} more: ${names}`,
    accounts: (n: number): string => (n === 1 ? '1 account' : `${n} accounts`),
    models: (n: number): string => (n === 1 ? '1 model' : `${n} models`),
    opensAs: 'Opens as',
    chat: 'Chat',
    terminal: 'Terminal',
    opensAsHint: 'Every agent can run as a chat or in its own terminal.',
    noTerminal: (cli: string): string => `${cli} cannot start in a terminal from here yet.`,
    terminalOnly: (cli: string): string => `${cli} opens in its own terminal.`,
    terminalNeedsProject: 'A terminal chat opens in a project. Pick a project first.',
    addHarness: 'Add an agent',
    thisChat: 'This chat',
    keepsHarness: 'This chat stays with its agent. To go on with another, hand it off below.',
    handOff: 'Hand off',
    continueElsewhere: 'Continue with another agent…',
    continueHint: 'New chat with a summary of this one. This chat stays.',
    continueNothing: 'Send a message first: there is nothing to hand off yet.',
    moveAccount: 'Move to another account…',
    moveHint: 'Asks first.',
    noOtherAccount: (cli: string): string => `${cli} has no other account here.`,
    accountsOf: (cli: string): string => `${cli} accounts`,
    switchingMoves: 'Switching moves this chat',
    addAccount: 'Add account',
    effortFor: (model: string): string => `Effort for ${model}`,
    effortDefault: 'Default',
    /** The toolbar word when no level is set: says what is default, so it never reads as the model. */
    effortDefaultWord: 'Default',
    /** ticket 1804: the model chip while the agent's model list is not read yet: a neutral word, never the agent's own name again. */
    modelUnreadWord: 'Model',
    modelUnreadName: 'list not read yet',
    noEffort: 'This model has no effort setting.',
    searchModels: 'Search models',
    filterLabel: 'Show models',
    filterAll: 'All',
    filterStarred: 'Starred',
    filterLocal: 'Local',
    filterUncensored: 'Uncensored',
    /** The dimmed plus and mic of a box that opens a terminal (the terminal takes files and voice itself). */
    inTerminal: 'Type, paste and attach in the terminal once it opens.',
    openInTerminal: 'Open in terminal',
  },
  /** IDX-1700: what a Venice model row says (OpenCode's `venice/*` models), from Venice's own list. Never a made-up price or tier. */
  venice: {
    uncensoredTag: 'Uncensored',
    privacy: { private: 'Private', anonymized: 'Anonymized', e2ee: 'E2EE' },
    privacyHover: {
      private: 'Private: Venice keeps no copy of your prompts or replies.',
      anonymized: 'Anonymized: the model\'s maker may see the request, but not who sent it.',
      e2ee: 'End-to-end encrypted: only you and the model can read the request.',
    },
    /** The right-hand figure of a row: "$0.20 / $0.90". */
    price: (input: number, output: number): string => `$${money(input)} / $${money(output)}`,
    priceHover: (input: number | null, output: number | null): string => `Per million tokens: ${input === null ? 'input not reported' : `$${money(input)} in`}, ${output === null ? 'output not reported' : `$${money(output)} out`}.`,
    priceNotReported: 'Price not reported',
    /** A Venice row whose list could not be read (offline, switched off, or the model is not in it). */
    notReported: 'Venice price and privacy: not reported',
    /** Venice's note on the uncensored mark. */
    uncensoredHover: 'Uncensored: Venice applies minimal content filtering to this model. The model\'s maker may still filter.',
  },
  figures: {
    label: 'Context and limits',
    context: (pct: number): string => `${pct}% context`,
    contextShort: (pct: number): string => `${pct}%`,
    contextHover: (pct: number): string => `${pct}% of the context window used`,
    /** ticket 1754: one convention, LEFT, with the window named: "5-hour 35% left \u00b7 resets Thu 03:10". The countdown is in the hover. */
    plan: (win: string, left: number, clock: string | undefined): string => `${win} ${left}% left${clock ? ` \u00b7 resets ${clock}` : ''}`,
    planShort: (win: string, left: number): string => `${win} ${left}% left`,
    planHover: (win: string, left: number, countdown: string | undefined, clock: string | undefined): string => `${win}: ${left}% left${clock ? `, resets ${clock}` : ''}${countdown ? ` (in ${countdown})` : ''}`,
    planReached: (reset: string | undefined): string => `Limit reached${reset ? ` \u00b7 ${reset}` : ''}`,
    week: (win: string, left: number, clock: string | undefined): string => `${win} ${left}% left${clock ? ` \u00b7 resets ${clock}` : ''}`,
    weekShort: (win: string, left: number): string => `${win} ${left}% left`,
    weekHover: (win: string, left: number, countdown: string | undefined, clock: string | undefined): string => `${win}: ${left}% left${clock ? `, resets ${clock}` : ''}${countdown ? ` (in ${countdown})` : ''}`,
    /** A figure the harness did not report: named, dimmed, never 0. */
    notReported: (what: string, cli: string): string => `${what}: not reported by ${cli}`,
    notReadYet: (what: string): string => `${what}: not read yet`,
    billedPerToken: 'Billed per token',
    what: { context: 'Context', plan: 'Plan', week: 'Week' },
    cardRows: { context: 'Context used', plan: 'Plan left', week: 'Week' },
    meterAria: (summary: string): string => `Context and limits: ${summary}`,
  },
} as const;
