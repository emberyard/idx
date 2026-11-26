/**
 * One view of an account's plan limits (figure, words, state and reset per window) for every surface that shows one. The logic is
 * `limit-view.ts`; this file holds only the numbers and the words. Nothing here imports the giant config module.
 *
 * Window names follow the vendor where the glossary allows: Claude's own usage page (read 26 Nov 2026) says "Current session",
 * "This week" and "<model>" ("Up to 50% of your weekly limit"). "session" is a banned word in IDX copy, so the five-hour window keeps
 * the name "5-hour window", which is also how Anthropic's help pages describe it ("five-hour limit").
 */
export const LIMIT_VIEW = {
  /**
   * THE one direction of every plan-limit figure in the desktop app and both phone apps: "left" (what remains). A bar still fills with
   * what is USED; only the number beside it and its word follow this setting. Change it here and every surface follows.
   */
  direction: 'left' as 'left' | 'used',
  /** A reset closer than this reads as a duration ("in 2 h 5 min"); further out it is a clock time with the day ("Fri 03:30"). */
  durationUnderMs: 3 * 60 * 60 * 1000,
  /** A reset further out than this also names the date ("Fri 4 Dec 03:30"): a weekday alone would be ambiguous. */
  dateAfterMs: 6 * 24 * 60 * 60 * 1000,
  /** Under this share left, the account's own row may wear the warning tone. */
  lowLeftPercent: 30,
  /**
   * Window ids whose meaning no vendor page explains. They are kept in the data but never shown as a limit: Claude's
   * `seven_day_overage_included` carried a figure far below the weekly one (13% next to 81%) under the name "This week".
   */
  hiddenIds: ['seven_day_overage_included', 'overage'] as readonly string[],
  /** Display order: the vendor's own (Claude's page: Current session, This week, then each model). Unlisted ids follow, then credits. */
  order: ['five_hour', 'seven_day', 'weekly', 'monthly'] as readonly string[],
  weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as readonly string[],
  months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as readonly string[],
  copy: {
    names: {
      fiveHour: '5-hour window',
      week: 'This week',
      month: 'This month',
      /** A model's own weekly limit ("Fable this week"). */
      modelWeek: (model: string): string => `${model} this week`,
      /** Antigravity reports one bucket per model group. */
      groupFiveHour: (group: string): string => `${group} · 5-hour window`,
      groupWeek: (group: string): string => `${group} this week`,
    },
    /** A share USED in the one direction (`direction`): "19% left" or "81% used". The word is always beside the number. */
    figure: (usedPct: number): string => (LIMIT_VIEW.direction === 'left' ? `${Math.max(0, 100 - usedPct)}% left` : `${usedPct}% used`),
    reached: 'Limit reached',
    notReported: 'Not reported',
    resets: (when: string): string => `Resets ${when}`,
    resetsUnknown: 'Reset time not reported',
    inMinutes: (mins: number): string => `in ${Math.max(1, mins)} min`,
    inHours: (hours: number, mins: number): string => `in ${hours} h${mins > 0 ? ` ${mins} min` : ''}`,
    today: 'Today',
    tomorrow: 'Tomorrow',
    /** A figure older than `ACCOUNTS.usage.staleAfterMs` (the one staleness threshold). */
    asOf: (age: string): string => `as of ${age} ago`,
    age: { minutes: (n: number): string => `${n} min`, hours: (n: number): string => `${n} h`, days: (n: number): string => `${n} ${n === 1 ? 'day' : 'days'}` },
    /** The account's one plain sentence beside its row. It never repeats a figure: the row beside it carries the figure. */
    near: (name: string): string => `${name}: close to the limit.`,
    reachedLine: (name: string): string => `${name}: limit reached.`,
    /** Hover text of a figure: what it is and when it was read. */
    readAt: (clock: string): string => `Read at ${clock}`,
    estimated: 'Estimated between readings, not reported by the agent.',
    measured: 'As the agent reported it.',
    /** The fold under the summary row that lists the account's other windows. */
    more: (n: number): string => `${n} more ${n === 1 ? 'limit' : 'limits'}`,
  },
} as const;
