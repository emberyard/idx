/**
 * IDX-1604: Run watch. ONE list of everything the app started that is running now (agent processes, chat turns, helpers, Worker chats,
 * background jobs) and five rules over it, so nothing runs forever without anyone knowing. Rules only: no model, no network, no spend.
 * It reads what the host already holds (its process list, the job watcher, the chat-agents scan, the worker table, the per-reply
 * usage ledger) and never scans more than what is live. It stops nothing by itself.
 * Own file (like `config-supervisor.ts`) so other work on config does not collide. Browser-safe: no node built-ins.
 * Pure logic: `run-watch.ts`.
 */

export type RunRuleId = 'long' | 'silent' | 'orphan' | 'token' | 'leftover';

interface RuleRow {
  readonly word: string;
  readonly label: string;
  readonly help: string;
  /** '' = no number to set. */
  readonly unit: string;
  readonly defaultValue: number;
  readonly limits: { readonly min: number; readonly max: number };
  /** True = the flag also reaches the person as one quiet note. False = shown in the list and counted only. */
  readonly push: boolean;
}

const limits = (min: number, max: number) => ({ min, max }) as const;

export const RUN_WATCH = {
  /** The Labs row; ships On. Off = nothing is flagged or listed, and nothing is deleted. */
  labId: 'run.watch',
  /** Order in Settings and the tie-break in a row's flags. */
  ids: ['orphan', 'token', 'long', 'silent', 'leftover'] as readonly RunRuleId[],
  rules: {
    long: {
      word: 'Long run', label: 'Has run for hours',
      help: 'Alive for longer than this. Time the Mac slept is not counted. A chat counts only while a reply is being written, not while it waits for you.',
      unit: 'hours', defaultValue: 6, limits: limits(1, 720), push: false,
    },
    silent: {
      word: 'Silent', label: 'Alive, but nothing new',
      help: 'Alive with no sign of activity for this long. Not applied to a thing whose activity the app cannot see; those say "activity not observed".',
      unit: 'minutes', defaultValue: 30, limits: limits(1, 1_440), push: false,
    },
    orphan: {
      word: 'No owner', label: 'Its parent chat is gone',
      help: 'The chat that started it is archived, deleted or gone, or the Team Lead or CEO that leads this Worker no longer exists.',
      unit: '', defaultValue: 0, limits: limits(0, 0), push: true,
    },
    token: {
      word: 'Token cap', label: 'Used a lot of tokens',
      help: 'A helper or Worker has used more than this many tokens (input and output, from the per-reply usage record). 0 = no cap.',
      unit: 'thousand tokens', defaultValue: 5_000, limits: limits(0, 1_000_000), push: true,
    },
    leftover: {
      word: 'Leftover', label: 'Marked running, nothing alive',
      help: 'A record still says it is running, but no process or sign of life backs it. Clear removes only the stale record.',
      unit: '', defaultValue: 0, limits: limits(0, 0), push: false,
    },
  } as Readonly<Record<RunRuleId, RuleRow>>,
  /** The host looks again this often (ms). The list is also rebuilt on demand, at most once per `cacheMs`. */
  tickMs: 30_000,
  cacheMs: 1_000,
  /** `running.changed` goes out at most this often (ms). */
  debounceMs: 750,
  /** A tick that arrives later than this after the last one means the Mac slept; that span is not counted as running time (ms). */
  wakeGapMs: 120_000,
  /** Sleep spans remembered for the long-run clock. */
  sleepSpansMax: 64,
  /** Rows returned at most; counts always cover everything. */
  listMax: 500,
  /** Rows of usage per query (the ids are bound, never inlined). */
  tokenChunk: 400,
  /** Token totals are read again at most this often (ms). */
  tokenCacheMs: 15_000,
  /** One in-app note per thing and rule at most this often (ms). */
  alertCooldownMs: 30 * 60_000,
  alertDelayMs: 1_000,
  /** Diagnostics reads the list again this often while it is open (ms). */
  uiRefreshMs: 5_000,
  kinds: ['chat', 'helper', 'worker', 'job', 'detached', 'agent'] as const,
  /**
   * ticket 1792: "Running on this Mac", the calm page of the background programs chats started (background shells, detached jobs, detached
   * agents). Reads the same list; adds the processor, memory and port of the KNOWN pids only (never a scan of other processes). Nothing here
   * stops anything by itself; Stop asks once. A long run (the `long` rule's limit, 6 h by default) is a quiet word, never amber.
   */
  view: {
    labId: 'run.watch',
    /** The kinds the page lists. Chat programs, replies, helpers and Workers have their own homes. */
    kinds: ['job', 'detached', 'agent'] as const,
    /** The page reads again this often while it is open (ms), besides when the host says the list changed. */
    refreshMs: 5_000,
    /** The process list and the listening-port look are asked again at most this often (ms). */
    resourcesCacheMs: 4_000,
    /** At most this many pids per look. */
    pidsMax: 200,
    probeTimeoutMs: 4_000,
    /** ticket 1912: a preview older than this is offered by "Stop old previews". */
    oldPreviewMs: 24 * 60 * 60_000,
    /** Processor and memory are named only from here on: 40 rows of "0.0% CPU, 10 MB" say nothing. */
    cpuShownFrom: 5,
    rssShownFrom: 100 * 1024 * 1024,
    /** Programs stopped at the same time by "Stop old previews". */
    stopAtOnce: 4,
    copy: {
      title: 'Running on this Mac',
      command: 'Running on this Mac',
      intro: 'Programs your chats left running. They stay until you stop them.',
      sum: (n: number, memory: string | null): string => [`${n} ${n === 1 ? 'program' : 'programs'} your chats left running`, ...(memory ? [`${memory} of memory`] : [])].join(' · '),
      empty: 'Nothing is running that your chats started.',
      off: 'Run watch is off, so this list is empty.',
      footerLine: (n: number): string => `${n} background ${n === 1 ? 'program' : 'programs'}`,
      footerHelp: 'Previews and other programs your chats left running. Click to see them.',
      startedBy: 'Started by',
      noChat: 'A chat that is gone',
      address: (port: number): string => `localhost:${port}`,
      morePorts: (n: number): string => `+${n}`,
      open: 'Open',
      openHelp: (port: number): string => `Open localhost:${port}`,
      cpu: (pct: number): string => `${Math.round(pct)}% CPU`,
      network: 'Open to your network',
      networkHelp: 'Other devices on the same network can reach this too, not only this Mac.',
      stop: 'Stop',
      stopAsk: (name: string): string => `Stop ${name}?`,
      stopBody: 'Nothing is deleted. Ask the chat to start it again if you need it.',
      stopAppBody: 'This is an app of its own. Other things on this Mac may be using it.',
      stopConfirm: 'Stop it',
      stopKeep: 'Keep it running',
      stopped: 'Stopped',
      oldButton: (n: number): string => `Stop old previews (${n})`,
      oldTitle: 'Stop old previews?',
      oldBody: 'Running for more than a day. Nothing is deleted, and a chat can start one again. Untick what you want to keep.',
      oldConfirm: (n: number): string => (n === 1 ? 'Stop 1 preview' : `Stop ${n} previews`),
      oldCancel: 'Cancel',
      oldBusy: 'Stopping\u2026',
      oldDone: (n: number): string => (n === 1 ? '1 preview stopped' : `${n} previews stopped`),
      oldFailed: (n: number): string => `${n} could not be stopped`,
      stopFailed: 'Could not stop it',
      notRunning: 'It is not running any more.',
      openChat: 'Open the chat',
      diagnosticsLink: 'Open the Running on this Mac page',
      projectNone: 'No project',
    },
  },
  copy: {
    section: 'Running now',
    hint: 'Everything the app started that is running: chat programs, replies, helpers, Workers and background jobs. A flag says what it saw; nothing here stops anything by itself.',
    empty: 'Nothing is running.',
    off: 'Run watch is off.',
    kind: { chat: 'Chat', helper: 'Helper', worker: 'Worker', job: 'Background job', detached: 'Detached job', agent: 'Detached agent' } as Readonly<Record<'chat' | 'helper' | 'worker' | 'job' | 'detached' | 'agent', string>>,
    startedBy: (who: string): string => `started by ${who}`,
    /** IDX-1620: "Team Lead api", but never "Team Lead Team Lead": a chat whose own name already starts with the role word is named as it is. */
    leadBy: (role: 'ceo' | 'team_lead' | null, who: string): string => {
      const word = role === 'ceo' ? 'CEO' : role === 'team_lead' ? 'Team Lead' : 'lead';
      return who.trim().toLowerCase().startsWith(word.toLowerCase()) ? who.trim() : `${word} ${who}`;
    },
    since: (age: string): string => `running ${age}`,
    lastActive: (age: string): string => `last activity ${age} ago`,
    notObserved: 'activity not observed',
    tokens: (n: string): string => `${n} tokens`,
    parentGone: 'parent chat is gone',
    parentArchived: 'parent chat is archived',
    proven: 'alive (checked)',
    record: 'only a record says it runs',
    stop: 'Stop',
    clear: 'Clear',
    open: 'Open',
    review: 'Review',
    noProject: 'No project',
    flag: {
      long: (age: string, hours: number): string => `Running for ${age}, longer than the ${hours} h limit.`,
      silent: (age: string): string => `Alive, but nothing new for ${age}.`,
      orphan: (why: string): string => `No owner: ${why}.`,
      token: (used: string, cap: string): string => `Used ${used} tokens, over the cap of ${cap}.`,
      leftover: 'A record says it runs, but nothing alive backs it. Clear removes the record.',
    },
    alertTitle: { long: 'Has run for hours', silent: 'Nothing new for a while', orphan: 'Running with no owner', token: 'Over its token cap', leftover: 'A stale record' } as Readonly<Record<RunRuleId, string>>,
    // The Home line: only the parts that are above zero, joined with " · ".
    home: {
      long: (n: number, hours: number): string => `${n === 1 ? '1 thing has' : `${n} things have`} run over ${hours} h`,
      silent: (n: number, min: number): string => `${n} ${n === 1 ? 'has' : 'have'} had no activity for ${min} min`,
      orphan: (n: number): string => `${n} ${n === 1 ? 'has' : 'have'} no owner`,
      token: (n: number): string => `${n} over the token cap`,
      leftover: (n: number): string => `${n} stale ${n === 1 ? 'record' : 'records'}`,
      review: 'Review',
    },
    // The quit and restart dialogs.
    settingsTitle: 'Run watch rules',
    pauseTitle: 'Pause and ask at the token cap',
    pauseHelp: 'When a Worker passes the token cap, stop its current reply and ask you. Off by default. A helper inside a chat cannot be paused alone.',
    on: 'On', off2: 'Off',
    reset: 'Reset to default',
    invalid: (min: number, max: number): string => `Enter a whole number from ${min} to ${max}.`,
    settingsNote: 'Rules only: nothing here calls a model or the network. Changes apply on the next check.',
    stopFailed: 'Could not stop it',
    cleared: 'Stale record cleared',
    notFound: 'It is not running any more.',
    tool: {
      stopHelp: 'Stop one background program a chat started (a background shell, a detached job or agent) by its id from idx_running_list. The chat that started it stays. Logged. It never stops a chat or a Worker (use the chat and Worker tools); a Team Lead reaches only its own project.',
      help: 'Everything the app started that is running now: kind, name, who started it, project, when, last activity, tokens, whether its parent is alive, and flags (long run, silent, no owner, token cap, leftover). A Team Lead sees its own project; the CEO sees all.',
    },
  },
} as const;

export const runRuleOn = (id: RunRuleId, off: readonly unknown[]): boolean => !off.includes(id);

/** The threshold a rule runs with: the person's whole number inside the rule's range, else the default. */
export function resolveRunLimit(id: RunRuleId, raw: number | null | undefined): number {
  const r = RUN_WATCH.rules[id];
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= r.limits.min && raw <= r.limits.max ? raw : r.defaultValue;
}
