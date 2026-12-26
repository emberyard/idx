/**
 * ticket 1602, ticket 1950: the words of the Usage page (limits, use, time). Words and numbers only; the page and its models read this table.
 * One file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */

const DAY = 86_400_000;

export const ACTIVITY_TABS = {
  /** ticket 1950, 2048: the headings of the one page, in order. Limits stand alone; use, Time and what was left at each reset are behind the one History row. */
  sections: { limits: 'Limits', history: 'History', use: 'Use', time: 'Time' },
  /** ticket 2048: what is behind the History row, beside its name. */
  historyHolds: 'Replies, tokens, cost and time',

  /** The range control: presets first, then Custom (one calendar for a range). All time starts at the first record the app holds. */
  range: {
    label: 'Period',
    presets: [
      { id: 'today', label: 'Today' },
      { id: 'week', label: '7 days' },
      { id: 'month', label: '30 days' },
      { id: 'thisMonth', label: 'This month' },
      { id: 'all', label: 'All time' },
      { id: 'custom', label: 'Custom' },
    ] as const,
    since: (day: string) => `since ${day}`,
    sinceUnknown: 'no record yet',
    covered: (words: string) => `Replies recorded: ${words}`,
    notRecordedBefore: (day: string) => `Not recorded before ${day}`,
    apply: 'Apply',
    cancel: 'Cancel',
    from: 'From',
    to: 'To',
    previousMonths: 'Previous months',
    nextMonths: 'Next months',
  },

  /** The four numbers of the Usage tab, in this order. Output tokens first, cost last. */
  numbers: {
    out: 'Tokens the agents wrote',
    replies: 'Replies',
    chats: 'Chats',
    cost: 'Cost',
    /** Under the cost figure when any account in range is on a plan: the figure is the list price, not a bill. */
    costPlan: 'list-price estimate · not billed on a plan',
    /** Under the cost figure when no account in range is on a plan: still the list price, not what the agent billed. */
    costList: 'list-price estimate',
    /** Added to the note when some replies had no price of their own yet. */
    guessed: (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'reply' : 'replies'} at a similar model’s price`,
    notReported: 'Not reported',
  },

  /** The breakdown switch. `work` is left out by the page when the ledger holds no thread of work (see `workNote`). */
  by: {
    label: 'Break down by',
    options: [
      { id: 'account', label: 'By account' },
      { id: 'cli', label: 'By agent' },
      { id: 'model', label: 'By model' },
      { id: 'project', label: 'By project' },
      { id: 'work', label: 'By work item' },
      { id: 'chat', label: 'By chat' },
    ] as const,
    defaultGroup: 'account' as 'account' | 'cli' | 'model' | 'project' | 'work' | 'chat',
    /** Why a thread of work is not offered. */
    workNote: 'No chat is linked to a work item yet.',
  },
  table: {
    name: { account: 'Account', cli: 'Agent', model: 'Model', project: 'Project', work: 'Thread of work', chat: 'Chat' } as Readonly<Record<string, string>>,
    replies: 'Replies',
    read: 'Tokens read',
    written: 'Tokens written',
    cacheShare: 'Read from cache',
    estimate: 'Estimate',
    estimateHint: 'List-price estimate from what the agent reported, at standard speed. Not what a plan bills.',
    total: 'Total',
    /** The totals row says which rows it leaves out. */
    totalLeaves: (n: number) => (n === 1 ? 'includes 1 row not shown' : `includes ${n} rows not shown`),
    totalAll: 'all rows',
    /** Rows whose agent reports no tokens: the token totals leave them out. */
    tokensLeave: (names: string) => `tokens leave out ${names}: not reported`,
    shown: 12,
    showAll: (n: number) => `Show ${n} more`,
    showFewer: 'Show fewer',
    barLabel: (name: string, pct: number) => `${name}: ${pct}% of the output tokens`,
  },
  perDay: { title: 'Replies per day' },

  /** Honest coverage under the Usage tab (IDX-1595): what the record does not hold is said in words, never shown as 0. */
  coverage: {
    notReportedBy: (agents: string) => `Not reported by ${agents}`,
    /** The older source, on its own line; never added to the totals above. */
    older: (replies: string, written: string | null, estimate: string | null, before: string | null, agents: string) =>
      `Older estimate (may count a reply more than once): ${replies} replies${written ? ` · ${written} written` : ''}${estimate ? ` · ${estimate}` : ''}${before ? ` · before ${before}` : ''} · ${agents}`,
    olderNote: 'Kept apart from the figures above: they come from the per-reply record, which counts each reply once.',
    /** Under the cost figure and in the Estimate column: always a list price, never a charge. */
    estimateLabel: 'list-price estimate',
    estimatePlan: 'list-price estimate · not billed on a plan',
    estimateMixed: 'list-price estimate · not billed on a plan; pay-per-token accounts are billed by the agent',
  },

  /** One small line under the Usage tab: how healthy the lasting record is (from `usage.ledgerHealth`). */
  ledger: {
    label: 'Usage record',
    /** IDX-1620: the whole record (every period), so a card for one period may say fewer; one reply is "1 reply", never "1 replies". */
    line: (rows: string, live: string, scan: string, files: string): string => `${rows} ${Number(rows.replace(/,/g, '')) === 1 ? 'reply' : 'replies'} recorded in all · ${live} · ${scan} · ${files}`,
    lastLive: (ago: string) => `last live reply ${ago}`,
    noLive: 'no live reply yet',
    lastScan: (ago: string) => `files scanned ${ago}`,
    noScan: 'no file scan yet',
    scanning: 'scanning files now',
    archived: (n: string) => (n === '1' ? '1 file archived' : `${n} files archived`),
    off: 'recording is off',
  },

  /** Loading and failure, every tab: the frame and the last figures stay; a small mark says it is updating. */
  status: {
    updating: 'Updating',
    failed: 'Could not refresh',
    tryAgain: 'Try again',
    nothing: 'Nothing recorded in this period.',
  },

  /** The Limits tab: one table. */
  limits: {
    checked: (minutes: number) => (minutes < 1 ? 'Checked just now' : `Checked ${minutes} min ago`),
    neverChecked: 'Not checked yet',
    recheckAll: 'Re-check all',
    rechecking: 'Checking…',
    columns: { account: 'Account', window: 'This window', resets: 'Resets in', others: 'Other windows', state: 'State' },
    accounts: (n: number) => (n === 1 ? '1 account' : `${n} accounts`),
    unusedLine: (n: number) => (n === 1 ? '1 more account, unused or not reporting' : `${n} more accounts, unused or not reporting`),
    showAll: 'Show all',
    hideUnused: 'Hide them',
    /** State words, in the order of the brief. */
    state: { low: 'Running low', use: 'Use before it resets', failed: 'Couldn’t check', notReported: 'Not reported', ok: 'OK', reached: 'Limit reached', metered: 'Pay per token' },
    tryAgain: 'Try again',
    resetsUnknown: 'Not reported',
    /** An account counts as using it before reset when this much of the week is gone and under `useBeforeUsed` is used. */
    useBeforeUsed: 70,
    useBeforeHours: 48,
    /** Higher plans first inside an agent: the first pattern that matches the plan name sets the rank. */
    planRank: [/20x|ultra|enterprise/i, /\bmax\b|\bpro\+|\bplus\b/i, /\bpro\b|team|business/i, /free|basic|go\b/i] as readonly RegExp[],
    metered: (spent: string) => `${spent} this month`,
    /** IDX-2036: the plan table's two window columns, and when each one refills. */
    fiveHour: '5-hour window',
    week: 'This week',
    resetsIn: (hours: number, minutes: number) => `Resets in ${[hours > 0 ? `${hours} h` : '', minutes > 0 || hours === 0 ? `${minutes} min` : ''].filter(Boolean).join(' ')}`,
    resetsAt: (when: string) => `Resets ${when}`,
    howCounted: 'How this is counted',
    costNotOnPlan: 'Cost: not reported on a plan.',
  },

  /** ticket 2019: what was still left at each reset, from the stored readings, read-only. Said as "left", like every limit. */
  history: {
    title: 'Left at each reset',
    weeks: 8,
    /** A reading taken more than this long before the reset reads "at least N%". */
    earlyMs: 60 * 60 * 1000,
    columns: { reset: 'Reset', left: 'Left', reading: 'Last reading' },
    left: (pct: number) => `${pct}% left`,
    /** The last reading was early, so this is the most that can have been left. */
    atMost: (pct: number) => `${pct}% left or less`,
    before: (when: string) => `${when} before the reset`,
    atReset: 'at the reset',
    summary: (name: string, avg: number, high: number, low: number) => `${name}: ${100 - avg}% left on average · ${high} ${high === 1 ? 'week' : 'weeks'} with 10% or less left · ${low} ${low === 1 ? 'week' : 'weeks'} with over 30% left`,
    highAt: 90,
    lowUnder: 70,
    none: (since: string | null) => (since === null ? 'No readings yet' : `No readings before ${since}`),
    noWeeks: 'No week has ended since the first reading',
    hours: (h: number) => (h < 1 ? 'under an hour' : h === 1 ? '1 hour' : `${h} hours`),
    days: (d: number) => (d === 1 ? '1 day' : `${d} days`),
  },

  /** The Time tab. */
  time: {
    yours: 'Your time',
    agents: 'Agents working',
    waited: 'Waited on you',
    notMeasured: 'Not measured',
    perDay: 'Per day',
    gap: (what: string) => `Not measured: ${what}`,
  },
  /** Hours of a day, for the per-day strip. */
  dayMs: DAY,
} as const;

export type ActivityBreakdownId = (typeof ACTIVITY_TABS.by.options)[number]['id'];
export type ActivityPresetId = (typeof ACTIVITY_TABS.range.presets)[number]['id'];
