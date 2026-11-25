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
  view: { hourTicks: [0, 6, 12, 18, 24] as readonly number[], hoursPerDay: 24, minMark: 0.0015, chatRows: 15, /** Activity: up to this many days draw lanes; a longer range draws one bar per day. */ laneDaysMax: 8 },
  /** IDX-732 P3: Jira-style worklog suggestions. No token, no posting: Copy and Open ticket only. */
  worklog: {
    /** Most days of cards shown (a week = 7). */
    maxCards: 40,
    /** Only a ticket day with at least this much of your time or agent time gets a card (a few seconds is noise). */
    minMs: 60_000,
    /** Jira's own time-spent granularity: the suggested duration is rounded to this (whole minutes). */
    roundMs: 60_000,
    /** The URL pattern: `{key}` is replaced by the ticket key; without it the key is appended to the base. */
    keyToken: '{key}',
    baseMax: 300,
    baseExample: 'https://yourteam.atlassian.net/browse/',
  },
  /** IDX-732 P5: Diagnostics history cards. */
  insights: {
    /** Rows kept per card, and rows shown before "Show all N". */
    turnRows: 50,
    shownRows: 8,
    jobRows: 50,
    releaseRows: 30,
    /** Days of needs-you response times and coverage. */
    days: 14,
    /** A turn at least this long that did not end normally, or is still going, is shown as possibly stuck (the same 30 min silence cap as background jobs). */
    stuckTurnMs: 30 * 60_000,
    /** The slow end of a response time (nearest rank). */
    percentile: 0.9,
  },
  exportDir: 'Downloads',
  exportFilePrefix: 'IDX-time',
  exportStampChars: 19,
  copy: {
    // Settings card (Diagnostics, next to the usage ledger)
    title: 'Time ledger',
    blurb: 'When you were in a chat, when agents worked, and how long they waited on you. Times and ids only; stays on this Mac.',
    switchNote: 'Recorded with the usage ledger: the Record usage switch above replies both on or off.',
    count: (n: number) => (n === 1 ? '1 span saved' : `${n.toLocaleString('en-US')} spans saved`),
    since: (day: string) => `since ${day}`,
    none: 'No spans yet',
    exportJson: 'Export JSON…',
    exportCsv: 'Export CSV…',
    exported: (path: string) => `Saved to ${path}`,
    exportFailed: 'Could not export the time ledger',
    resetLabel: 'Reset…',
    resetAria: 'Reset the time ledger…',
    resetConfirm: 'Delete every saved time span, and the saved job and update history? This cannot be undone.',
    resetDone: 'Time ledger cleared',
    open: 'Where did my time go',
    // The view
    viewTitle: 'Where did my time go',
    backToDiagnostics: 'Back to Diagnostics',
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
      agent: 'Agents working',
      wait: 'Waited on you',
      review: 'Reviewing',
      notMeasured: 'Away or closed',
    },
    /** Shown on the Waiting tile when several chats waited at once: the figure is the wall time, not the sum. */
    waitOnce: 'Chats waiting at the same time count once',
    tileHint: {
      focus: (product: string, limitMin: number) => `${product} in front, with input in the last ${limitMin} min`,
      agent: 'Time with at least one agent working',
      agentHours: (sum: string) => `Agent hours (all chats added up): ${sum}`,
      wait: 'From a request appearing to its answer',
      review: 'Your time on a finished reply, part of Your time',
      notMeasured: 'You were away, the screen was locked, the Mac was asleep, the app was closed or recording was off',
    },
    recordingSince: (day: string) => `Recording since ${day}`,
    neverRecorded: 'Nothing recorded yet. Spans start as soon as you use a chat.',
    neverRecordedHint: 'Spans start as soon as you use a chat.',
    off: 'Recording is off (Settings ▸ About and updates ▸ Diagnostics ▸ Usage ledger). Nothing new is added.',
    lanes: { you: 'You', agents: 'Agents', waits: 'Waiting on you', gaps: 'Away or closed' },
    gapCause: { idle: 'You were away', locked: 'Screen locked', asleep: 'Mac asleep', closed: 'App closed', off: 'Recording off', before: 'Before recording began' },
    byProject: 'By project',
    byChat: 'By chat',
    byCli: 'By agent',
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
    // Worklog suggestions (P3)
    worklogTitle: 'Worklog suggestions',
    worklogBlurb: 'One card per ticket and day, from what was measured. Nothing is posted: copy it, or open the ticket and add it there.',
    worklogYou: 'Your time',
    worklogAgent: 'Agent time',
    worklogReview: (t: string) => `${t} reviewing`,
    worklogChats: (n: number) => `${n} ${n === 1 ? 'chat' : 'chats'}`,
    worklogSuggest: 'Suggested worklog',
    worklogNoYou: 'No time of yours measured; agents only',
    worklogComment: (key: string, you: string, agent: string, chats: number) => `${key}: ${[you ? `${you} of my time` : '', agent ? `agents worked ${agent}` : ''].filter(Boolean).join(', ')} across ${chats} ${chats === 1 ? 'chat' : 'chats'}.`,
    worklogCopyText: (day: string, spent: string, comment: string) => `${day} · ${spent}\n${comment}`,
    copy: 'Copy',
    copied: 'Copied',
    copyFailed: 'Could not copy',
    openTicket: 'Open ticket',
    openFailed: 'Could not open the ticket',
    worklogNone: 'No ticket keys in the chat titles for this range, so there is nothing to suggest.',
    trackerTitle: 'Where do your tickets live?',
    trackerBody: 'Paste the address of a ticket page with the key replaced by {key}, or the part before the key. Asked once; change it any time on Activity ▸ Time.',
    trackerPlaceholder: 'https://yourteam.atlassian.net/browse/',
    trackerSave: 'Save',
    trackerCancel: 'Cancel',
    trackerInvalid: 'Enter an address starting with https:// (or http://).',
    trackerSaved: 'Ticket address saved',
    trackerLabel: 'Ticket address',
    trackerChange: 'Change',
    trackerNotSet: 'Not set',
    // Diagnostics history cards (P5)
    turnsTitle: 'Reply timeline',
    turnsBlurb: 'The last agent replies, newest first. Possibly stuck = ran 30 min or more and did not finish normally, or is still going. A long step and a hang look the same from outside.',
    turnsNone: 'No replies recorded yet.',
    turnsRunning: 'running',
    turnCols: { start: 'Started', took: 'Took', end: 'Ended', chat: 'Chat', cli: 'Agent' },
    turnEnd: { done: 'Finished', needs_you: 'Needed you', error: 'Error', stopped: 'Stopped', asleep: 'Mac slept', off: 'Recording off', restart: 'IDX closed' },
    stuck: 'Possibly stuck',
    jobsTitle: 'Background jobs',
    jobsBlurb: 'Every background job IDX saw start, kept across restarts. Possibly stuck = a wait loop that can never finish (seen at start). A job whose silence ran long is flagged live in the chat, not kept here.',
    jobsNone: 'No background jobs recorded yet.',
    jobCols: { start: 'Started', took: 'Ran', outcome: 'Ended', kind: 'Kind' },
    jobKind: { sdk: 'Agent task', detached: 'Detached' },
    jobOutcome: { completed: 'Completed', failed: 'Failed', stopped: 'Stopped', ended: 'Ended', interrupted: 'IDX closed' },
    jobRunning: 'running',
    jobSelfMatch: 'Possibly stuck: waits on its own command line',
    waitsTitle: 'Needs-you response times',
    waitsBlurb: 'From a request appearing to your answer. Mac = answered in IDX, Phone = answered from the phone.',
    waitsNone: 'No waits recorded in this range.',
    waitsMedian: 'Median',
    waitsP90: '90th percentile',
    waitsCount: 'Waits',
    waitsOldest: (age: string) => `Oldest open wait: ${age}`,
    waitsNoOpen: 'No wait is open now',
    waitWhere: { mac: 'Answered on Mac', phone: 'Answered on phone', dismissed: 'Dismissed', auto: 'Went away by itself' },
    waitCause: { permission: 'Approval', question: 'Question', error: 'Error' },
    waitByDay: 'By day',
    releasesTitle: 'Releases and updates',
    releasesBlurb: 'Versions this Mac ran, and each update: found, downloaded, restarted, or failed.',
    releasesNone: 'Nothing recorded yet. Updates are recorded from this version on.',
    releaseKind: { started: 'Running', installed: 'Installed', found: 'Update found', ready: 'Downloaded', restart: 'Restart for update', failed: 'Update failed' },
    releaseFrom: (v: string) => `from ${v}`,
    releaseDownload: (t: string) => `download ${t}`,
    releaseRestart: (t: string) => `restart ${t}`,
    coverageTitle: 'Share of the day measured',
    coverageBlurb: 'Time IDX was able to measure, out of the hours that passed. The rest is idle, locked, asleep, closed or recording off.',
    coverageNone: 'Nothing recorded yet.',
    coverageDay: (measured: string, total: string) => `${measured} of ${total}`,
  },
} as const;

export type TimeSpanKind = (typeof TIME_LEDGER.kinds)[number];
export type TimeSpanBasis = (typeof TIME_LEDGER.bases)[number];
export type TimeGapCause = (typeof TIME_LEDGER.gapCauses)[number];
export type TimeWaitCause = (typeof TIME_LEDGER.waitCauses)[number];
export type TimeClearCause = (typeof TIME_LEDGER.clearCauses)[number];
export type TimeAgentEnd = (typeof TIME_LEDGER.agentEnds)[number];
