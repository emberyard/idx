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
   * IDX-1549: a plan-limit bar FILLS with what is USED (left to right, like the context meter) and the words beside it give BOTH figures
   * ("20% used · 80% left", `copy.figure`). Where room is tight (a chip, a one-line sentence) the words keep "80% left" (`copy.short`):
   * what a person needs to decide. Change the words here and every surface follows.
   */
  /** A reset closer than this reads as a duration ("in 2 h 5 min"); further out it is a clock time with the day ("Fri 03:30"). */
  durationUnderMs: 3 * 60 * 60 * 1000,
  /** A reset further out than this also names the date ("Fri 4 Dec 03:30"): a weekday alone would be ambiguous. */
  dateAfterMs: 6 * 24 * 60 * 60 * 1000,
  /**
   * THE one visual rule of a plan-limit bar (`limitBar` in limit-view.ts), the same on the desktop and both phone apps. The bar fills with
   * what is USED, left to right (a progress bar, like the context meter); the words beside it say both ("20% used · 80% left").
   * - OK: more than `lowLeftPercent` left. Ink fill, ink figure, no state word.
   * - Low: `lowLeftPercent` or less left (the same line as `ACCOUNTS.usage.warnAtPercent`, 80 used; a test keeps them equal), or the
   *   agent's own warning. Amber fill and figure, one word (`copy.low`).
   * - Reached: the agent's own verdict, or a reading of a full window (100 used, nothing left). A full red fill with a red outline, the
   *   figure in red, then the reset. The figure is "Limit reached" only on the verdict; a full reading with no verdict says "100% used ·
   *   0% left" (a stored 100 can be a rounded 99.6 the agent still serves, IDX-364). Whether a chat is blocked is still decided only by
   *   the verdict (`limitReached`).
   * - Not reported: no bar at all, the words.
   * Exactly one state word per row; the figure of a reached row is that word.
   */
  bar: {
    lowLeftPercent: 20,
    /** A reading at this share left (or under) is drawn as Reached. */
    reachedLeftPercent: 0,
  },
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
      /** ticket 1754: the short names that stand before a figure ("Week 1% left"). An unknown window says its raw id. */
      short: {
        fiveHour: '5-hour',
        week: 'Week',
        month: 'Month',
        modelWeek: (model: string): string => `Week \u00b7 ${model}`,
        groupFiveHour: (group: string): string => `${group} \u00b7 5-hour`,
        groupWeek: (group: string): string => `${group} \u00b7 Week`,
      },
    },
    /** A share USED, beside a bar: both figures, "81% used · 19% left". The word is always beside the number. */
    figure: (usedPct: number): string => `${usedPct}% used · ${Math.max(0, 100 - usedPct)}% left`,
    /** Where room is tight (a chip, a sentence): what is left, "19% left". */
    short: (usedPct: number): string => `${Math.max(0, 100 - usedPct)}% left`,
    reached: 'Limit reached',
    /** The one state word of a Low row (amber). A Reached row's figure is `reached`; an OK row has no word. */
    low: 'Running low',
    notReported: 'Not reported',
    /**
     * The even-pace mark on a "used" bar: where the fill would end now if the window were used evenly. Fill past the mark = used
     * faster than even; short of it = slower.
     */
    paceMark: (usedAtPace: number): string => `Even pace mark: at an even pace about ${usedAtPace}% would be used by now. A fill past this mark means faster than even.`,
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

/**
 * The context meter is a different kind of meter from a plan limit: it FILLS UP (fill = used, the words say "N% used" / "full"), while a
 * plan-limit bar empties ("N% left"). It shares only the colour steps: ink, then amber when close, then red at the point a compaction is
 * forced. Its words never use the plan-limit words ("Running low", "Limit reached"), so nobody reads one as the other. Logic: `contextLevel`
 * in limit-view.ts.
 */
export const CONTEXT_METER = {
  /** From this share used: amber, "Close to full". */
  nearPercent: 80,
  /** From this share used: red, "Almost full": an agent that compacts by itself does so near the top of its window. */
  fullPercent: 95,
  copy: {
    near: 'Close to full: a compaction is near',
    full: 'Almost full: a compaction is due',
    /** Short marks for tight places (the composer ring, a chip). */
    nearShort: 'Close to full',
    fullShort: 'Almost full',
  },
} as const;

/**
 * ticket 1562: how Details and the message box show plan limits across accounts. The logic is `limit-table.ts`; this file holds only the
 * numbers and the words. Bars fill with what is USED (`LIMIT_VIEW.bar`) and the words beside them say both shares; the message-box figure
 * says what is LEFT. Time left is days and hours ("2d 5h", "5h 10m"); the date is only in hover text. Amber and red are the limit states of
 * `LIMIT_VIEW.bar`; unknown is "Not reported", never 0.
 */
export const LIMITS_TABLE = {
  /**
   * "Use it or lose it": a window with at least `minLeftPercent` left that resets within `withinMs` is marked on its row and listed under
   * "Use first". Only windows of these roles count: the 5-hour window refills so fast that unused room there is never worth a note.
   */
  useFirst: {
    minLeftPercent: 50,
    withinMs: 24 * 60 * 60 * 1000,
    roles: ['weekly'] as readonly string[],
  },
  /**
   * Plan tiers, highest first, matched as whole words against the plan label an account reports ("Max 20x", "Pro", "Ultra"). A label
   * that names none of them sorts last. Inside one tier a bigger multiplier ("20x") comes first.
   */
  planTiers: ['ultra', 'max', 'pro+', 'pro', 'plus', 'team', 'business', 'free'] as readonly string[],
  copy: {
    /** Time left, one form everywhere: "2d 5h", "5h 10m", "45m". */
    days: (d: number, h: number): string => (h > 0 ? `${d}d ${h}h` : `${d}d`),
    hours: (h: number, m: number): string => (m > 0 ? `${h}h ${m}m` : `${h}h`),
    minutes: (m: number): string => `${m}m`,
    /** The account the chat uses. */
    thisChat: 'This chat',
    /** Under each window: when it refills. */
    resetsIn: (when: string): string => `resets in ${when}`,
    /** The marked line on a window that would go unused. */
    useBefore: 'Use before it resets',
    /** The list at the top of the block. */
    useFirstTitle: 'Use first',
    useFirstLine: (account: string, window: string, leftPercent: number, when: string): string => `${account} \u00b7 ${window} \u00b7 ${leftPercent}% left \u00b7 resets in ${when}`,
    notReported: 'Not reported',
    payPerUse: 'Pay per use',
    /** ticket 1754: ONE figure convention on every surface: the window, what is LEFT, then the reset as a clock day ("Week 1% left \u00b7 resets Thu 03:10"). */
    figure: (window: string, leftPercent: number, clock: string | undefined): string => `${window} ${leftPercent}% left${clock ? ` \u00b7 resets ${clock}` : ''}`,
    /** The same figure without the reset (a narrow chip). */
    figureShort: (window: string, leftPercent: number): string => `${window} ${leftPercent}% left`,
    /** The hover form: the countdown lives here. */
    figureHover: (window: string, leftPercent: number, countdown: string | undefined, clock: string | undefined): string => `${window}: ${leftPercent}% left${clock ? `, resets ${clock}` : ''}${countdown ? ` (in ${countdown})` : ''}`,
    chipHover: (account: string, name: string, leftPercent: number, resets: string | undefined, countdown?: string): string => `${account} \u00b7 ${name} \u00b7 ${leftPercent}% left${resets ? ` \u00b7 resets ${resets}` : ''}${countdown ? ` (in ${countdown})` : ''}`,
  },
} as const;
