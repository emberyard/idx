/**
 * IDX-1716 event feed: a read-only view over the records the app already keeps (usage ledger, time ledger, approvals, chat
 * messages' tool calls, background jobs, limit waits, error records), written as one append-only JSONL file per local day in
 * `<data folder>/events/YYYY-MM-DD.jsonl` and served by the read-only tools `idx_events` and `idx_day_summary`.
 * Ids, times, counts, durations and cost only: never prompt or message text, tool input or output, file contents, window
 * titles or secrets. NULL = not reported, never 0. Same switch as the usage ledger (`usageTracking`) plus its Labs row.
 * Every word and limit of the feature lives here.
 */
export const EVENT_FEED = {
  labId: 'data.event-feed',
  /** Schema version written as `v` on every line. Bump only for a change a reader must know about (a field that changes meaning). */
  schema: 1,
  /** Folder under the data folder; one file per local day. */
  dir: 'events',
  fileExt: '.jsonl',
  /** Every kind a line can have, in the order the schema doc lists them. */
  kinds: [
    'turn', 'agent.work', 'wait', 'approval.asked', 'approval.answered',
    'tool', 'test', 'build', 'file.change', 'git.commit', 'git.push', 'pr.open',
    'subagent', 'job', 'limit.hit', 'error', 'crash', 'idx.closed',
  ] as const,
  /** The kinds that are one tool call each (a test run is a shell call the app recognised as one). */
  toolKinds: ['tool', 'test', 'build', 'file.change', 'git.commit', 'git.push', 'pr.open'] as const,
  /** How often the host appends what is new. */
  tickMs: 30_000,
  /** The first pass after a start reads this many past local days (a crash-closed span or a late record lands in its own day's file). */
  startLookbackDays: 7,
  /** ticket 1905: the first pass after a start waits this long; the settings row with the time of the last whole pass, saved this often. */
  firstPassMs: 20_000,
  /** The whole window is read in pieces: this much of one chat at a time, this long (ms) before a pause of this long. */
  collectSliceMs: 15 * 60_000,
  collectBudgetMs: 12,
  collectPauseMs: 8,
  passKey: 'eventFeed.lastPass',
  passSaveMs: 5 * 60_000,
  /** Every later pass reads today and this many days before it. */
  tickLookbackDays: 1,
  /** Ticket 1851: after the first pass, the tool-call scan (it reads every tool row of every active chat) looks back only this far; a tool call that runs longer is still written by the start-up pass. */
  toolWindowMs: 6 * 60 * 60 * 1000,
  /**
   * IDX-1900: a pass reads only the messages stored since the last one, going back this much further (a row can still be rewritten shortly
   * after it was stored). Every `toolFullMs` one pass reads the whole `toolWindowMs` again, for anything rewritten later than that.
   */
  toolOverlapMs: 5 * 60 * 1000,
  toolFullMs: 30 * 60 * 1000,
  /** The first time the feed is on it writes what the records hold for this many past days; after an Off it starts again from the moment it is back On. */
  backfillDays: 7,
  /** The settings-table row that holds the earliest time the feed may write (`"off"` while it is off). Not a person-facing setting. */
  sinceKey: 'eventFeed:since',
  /** A string field longer than this is cut (ids, names and relative paths are short). */
  maxFieldChars: 300,
  /** A tool or agent name must look like a name; anything else is written as `other`. */
  namePattern: /^[A-Za-z0-9_.:@/-]{1,80}$/,
  /** Tools whose call changes a file: their event is `file.change` with the project-relative path (when the store has one inside the project). */
  fileTools: ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'write_file', 'replace', 'edit_file', 'apply_patch'] as readonly string[],
  /** Tools whose input is a shell command the app classifies (the command text itself is never written). */
  shellTools: ['Bash', 'run_shell_command', 'shell', 'terminal', 'execute', 'local_shell'] as readonly string[],
  /**
   * Shell command classes. Checked per step of the command (split at `&&`, `||`, `;`, `|`), first step that matches wins. A leading `cd x`,
   * `VAR=value` or `timeout N` is skipped. Only the class reaches the feed.
   */
  commands: [
    { kind: 'pr.open', re: /^gh\s+pr\s+create\b/ },
    { kind: 'git.push', re: /^git(\s+-C\s+\S+)?\s+push\b/ },
    { kind: 'git.commit', re: /^git(\s+-C\s+\S+)?\s+commit\b/ },
    { kind: 'test', re: /^(pnpm|npm|yarn|bun)(\s+(--?\S+(\s+[^-\s]\S*)?|exec))*(\s+run)?\s+(test|vitest|jest)(\b|:)/ },
    { kind: 'test', re: /^((npx|bunx)\s+|pnpm\s+(exec|dlx)\s+)?(vitest|jest|mocha|pytest|playwright\s+test)\b/ },
    { kind: 'test', re: /^(go|cargo|swift|dotnet|mix|deno)\s+test\b/ },
    { kind: 'test', re: /^python3?\s+-m\s+(pytest|unittest)\b/ },
    { kind: 'test', re: /^(make|just)\s+test\b/ },
    { kind: 'test', re: /^xcodebuild\b.*\btest\b/ },
    { kind: 'test', re: /^(\.\/)?gradlew?\s+test\b/ },
    { kind: 'build', re: /^(pnpm|npm|yarn|bun)(\s+--?\S+(\s+[^-\s]\S*)?)*(\s+run)?\s+build(\b|:)/ },
    { kind: 'build', re: /^(go|cargo|swift|dotnet)\s+build\b/ },
    { kind: 'build', re: /^(npx\s+)?tsc\b/ },
    { kind: 'build', re: /^(make|just)(\s+(build|all))?\s*$/ },
    { kind: 'build', re: /^(xcodebuild|docker\s+build)\b/ },
    { kind: 'build', re: /^(\.\/)?gradlew?\s+(build|assemble)\b/ },
  ] as ReadonlyArray<{ kind: 'test' | 'build' | 'git.commit' | 'git.push' | 'pr.open'; re: RegExp }>,
  /** Error records that count as a crash (a process gone or an uncaught fault); the rest are `error`. */
  crash: { components: ['crash'] as readonly string[], kinds: ['uncaught', 'unhandledRejection', 'gone', 'exit'] as readonly string[] },
  /** Background job task types that are a sub-agent (the rest are `job`). */
  subagentTaskTypes: ['local_agent', 'remote_agent'] as readonly string[],
  /** Approval log outcomes -> who answered. */
  answeredBy: {
    'you-allowed': 'you', 'you-denied': 'you', 'allowed-away': 'idx', 'allowed-timeout': 'idx', 'allowed-bypass': 'idx', 'away-chose': 'idx',
  } as Readonly<Record<string, 'you' | 'idx'>>,
  /** `idx_events`: most days one call may span, default and most rows. */
  tools: { rangeMaxDays: 31, limitDefault: 100 },
  copy: {
    eventsHelp: 'Lines of the daily event file: replies, tool calls, tests, builds, file changes, commits, approvals, waits, agent time, jobs, limit hits, errors. Ids, times, counts and cost only, never text. Filter by day, since/until (ms), kinds, chat. Pass nextCursor as cursor.',
    summaryHelp: 'One local day in numbers, from the daily event file: replies, tool calls, tests and builds (and failures), approvals, time waiting on the person, time agents worked, tokens and cost where reported (null = not reported), errors. Totals, per project and per agent.',
    off: 'The event feed is off: it is written only while both Record usage and Daily event file are on in Settings.',
    badDay: 'day must be a date like 2026-12-13.',
    badRange: (max: number) => `since must be before until, and the range at most ${max} days.`,
  },
} as const;

export type EventKind = (typeof EVENT_FEED.kinds)[number];
export type ToolEventKind = (typeof EVENT_FEED.toolKinds)[number];
