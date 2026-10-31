/**
 * IDX-732 time ledger: IDX's own time spans (your focus, agent working, waiting on you, review, and the gaps it could not
 * measure). Local only, ids and times, never content. Recorded under the usage ledger's switch (`usageTracking`), with its
 * own Reset and Export. Every word and limit of the feature lives here.
 */
export const TIME_LEDGER = {
  kinds: ['focus', 'agent', 'wait', 'review', 'gap'] as const,
  /** How a span was measured: `exact` from a signal, `output` judged from a terminal's output (no hooks), `derived` from other spans. */
  bases: ['exact', 'output', 'derived'] as const,
  /** Why a stretch was not measured. `before` (the range starts before recording began) is computed, never stored. */
  gapCauses: ['idle', 'locked', 'asleep', 'closed', 'off'] as const,
  waitCauses: ['permission', 'question', 'error'] as const,
  /** How a wait ended: answered on the Mac, answered from the phone, dismissed, or it went away by itself (the chat moved on). */
  clearCauses: ['answered', 'phone', 'dismissed', 'auto'] as const,
  /** How an agent span ended. `asleep` = the Mac went to sleep (a CLI cannot work then); the span starts again on wake. */
  agentEnds: ['done', 'needs_you', 'error', 'stopped', 'asleep', 'off'] as const,
  /** "Your time" = an IDX window is the key window AND there was keyboard or pointer input within this long (Rahul, 31 Oct: 3 min). */
  idleLimitMs: 3 * 60_000,
  /** Open spans carry a heartbeat this often, so a crash closes them at the last beat, not at the next start. */
  heartbeatMs: 60_000,
  /** Desktop main samples the system idle time this often (plus at once on lock, sleep and app focus changes). */
  presenceTickMs: 15_000,
  /** A presence report older than this is unknown: no focus time is counted until the next one. */
  presenceStaleMs: 60_000,
  /** A phone call that named the chat this shortly before its wait ended = the wait was answered from the phone. */
  phoneClearMs: 15_000,
  /** A dismiss this shortly before the wait ended = dismissed. */
  dismissClearMs: 5_000,
  /** A restart gap shorter than this is not written (a quick host restart is not a hole worth showing). */
  closedGapMinMs: 5_000,
  /** `time.summary` accepts at most this many days at once. */
  rangeMaxDays: 31,
  /** The view: hour ticks under the lanes, the thinnest mark (share of a day, so a 30 s span still shows), chats listed. */
  view: { hourTicks: [0, 6, 12, 18, 24] as readonly number[], hoursPerDay: 24, minMark: 0.0015, chatRows: 15 },
  exportDir: 'Downloads',
  exportFilePrefix: 'IDX-time',
  exportStampChars: 19,
  copy: {
    // Settings card (Diagnostics, next to the usage ledger)
    title: 'Time ledger',
    blurb: 'When you were in a chat, when agents worked, and how long they waited on you. Times and ids only; stays on this Mac.',
    switchNote: 'Recorded with the usage ledger: the Record usage switch above turns both on or off.',
    count: (n: number) => (n === 1 ? '1 span saved' : `${n.toLocaleString('en-US')} spans saved`),
    since: (day: string) => `since ${day}`,
    none: 'No spans yet',
    exportJson: 'Export JSON…',
    exportCsv: 'Export CSV…',
    exported: (path: string) => `Saved to ${path}`,
    exportFailed: 'Could not export the time ledger',
    resetLabel: 'Reset…',
    resetAria: 'Reset the time ledger…',
    resetConfirm: 'Delete every saved time span? This cannot be undone.',
    resetDone: 'Time ledger cleared',
    open: 'Where did my time go',
    // The view
    viewTitle: 'Where did my time go',
    nav: 'Time',
    paletteCommand: 'Where did my time go',
    sidebarButton: 'Where did my time go',
    day: 'Day',
    week: 'Week',
    previous: 'Earlier',
    next: 'Later',
    today: 'Today',
    tiles: {
      focus: 'Your time',
      agent: 'Agents worked',
      wait: 'Waited on you',
      review: 'Reviewing',
      notMeasured: 'Not measured',
    },
    tileHint: {
      focus: (product: string, limitMin: number) => `${product} in front, with input in the last ${limitMin} min`,
      agent: 'Summed per chat; chats working side by side each count',
      agentWall: (wall: string) => `${wall} with at least one agent working`,
      wait: 'From a request appearing to its answer',
      review: 'Your time on a finished reply, part of Your time',
      notMeasured: 'No input, screen locked, Mac asleep, app closed or recording off',
    },
    recordingSince: (day: string) => `Recording since ${day}`,
    neverRecorded: 'Nothing recorded yet. Spans start as soon as you use a chat.',
    off: 'Recording is off (Settings ▸ Diagnostics ▸ Usage ledger). Nothing new is added.',
    lanes: { you: 'You', agents: 'Agents', waits: 'Waiting on you', gaps: 'Not measured' },
    gapCause: { idle: 'No input', locked: 'Screen locked', asleep: 'Mac asleep', closed: 'App closed', off: 'Recording off', before: 'Before recording began' },
    byProject: 'By project',
    byChat: 'By chat',
    byCli: 'By CLI',
    byTicket: 'By ticket',
    columns: { name: 'Name', focus: 'You', agent: 'Agents', wait: 'Waited', review: 'Review' },
    noProject: 'No project',
    unknownChat: 'Chat no longer listed',
    noTicket: 'No ticket key in the title',
    empty: 'Nothing measured in this range.',
    outputBasis: (t: string) => `${t} of agent time is judged from terminal output (no exact signal)`,
    waits: (n: number, median: string | null) => (n === 0 ? 'No waits' : `${n} ${n === 1 ? 'wait' : 'waits'}${median ? ` · median ${median}` : ''}`),
    restartClosed: (n: number) => `${n} ${n === 1 ? 'span was' : 'spans were'} closed by a restart (at the last heartbeat)`,
    unmeasuredValue: 'not measured',
    // The chat header tooltip line
    headerLine: (you: string, agent: string, waited: string) => `Time ledger: you ${you} · agent ${agent} · waited on you ${waited}`,
    headerNone: 'Time ledger: nothing measured for this chat yet',
  },
} as const;

export type TimeSpanKind = (typeof TIME_LEDGER.kinds)[number];
export type TimeSpanBasis = (typeof TIME_LEDGER.bases)[number];
export type TimeGapCause = (typeof TIME_LEDGER.gapCauses)[number];
export type TimeWaitCause = (typeof TIME_LEDGER.waitCauses)[number];
export type TimeClearCause = (typeof TIME_LEDGER.clearCauses)[number];
export type TimeAgentEnd = (typeof TIME_LEDGER.agentEnds)[number];
