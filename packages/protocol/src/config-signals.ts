/**
 * Ticket 1583: anonymous usage signals. Once a day the host sends ONE small JSON document of counts to `SIGNALS.endpoint`. This file is the
 * whole list of what can be in it: every id the document may carry is listed here, so free text is impossible by type. The owner approves
 * this list before release; `TELEMETRY.md` lists the same keys (a test fails when the two disagree). Words and limits live here.
 */

/** Built-in agent ids. A custom or ACP agent is counted as `custom`, never named. */
export const SIGNAL_AGENTS = ['claude', 'codex', 'gemini', 'antigravity', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'custom'] as const;
/** Features counted by the number of times they were opened in a day. */
export const SIGNAL_FEATURES = ['settings', 'activity', 'details', 'browser', 'terminal', 'files', 'diff', 'agents-panel', 'search', 'phone', 'voice', 'rewind', 'snapshots', 'labs'] as const;
/** Error kinds counted by how many times they happened in a day. */
export const SIGNAL_ERRORS = ['start-failure', 'db-problem', 'host-restart', 'update-failed'] as const;
export type SignalAgent = (typeof SIGNAL_AGENTS)[number];
export type SignalFeature = (typeof SIGNAL_FEATURES)[number];
export type SignalError = (typeof SIGNAL_ERRORS)[number];

/** The top-level keys of the document, in order. `TELEMETRY.md` has one table row per key. */
export const SIGNAL_DOC_KEYS = ['v', 'install', 'day', 'app', 'channel', 'os', 'chip', 'locale', 'agents', 'chats', 'replies', 'features', 'errors', 'minutes'] as const;

export const SIGNALS = {
  /** The Labs row (ships On: the owner's decision of 2 Dec 2026); its switch is on the capabilities page, the Settings > Data switch is the host setting `usageSignals`. */
  labId: 'app.signals',
  /** The one address the document is posted to. */
  endpoint: 'https://idx.irahulsoni.com/s',
  schemaVersion: 1,
  /** A request is dropped after this long. It never delays start-up or a chat. */
  timeoutMs: 8000,
  /** A day that could not be sent is kept this many days, then dropped. */
  keepDays: 7,
  /** The first send waits this long after the host starts, so start-up is never slowed. */
  firstDelayMs: 90_000,
  /** The timer checks whether a day is due this often. */
  checkMs: 30 * 60_000,
  /** File in the data folder holding the install id and the pending days. */
  file: 'signals.json',
  /** Always off when set to these values (the common `DO_NOT_TRACK` convention, and our own). */
  env: { off: 'IDX_SIGNALS', doNotTrack: 'DO_NOT_TRACK', channel: 'IDX_SIGNALS_CHANNEL' },
  docFile: 'TELEMETRY.md',
  /**
   * A feature id the windows already report (`usage.event`) maps to one signal feature. Matching is by exact id, or by `settings.` prefix
   * for Settings pages; anything else is not counted. A Settings page counts as `settings`, except the three named here.
   */
  fromUsageEvent: {
    'panel.details': 'details', 'panel.browser': 'browser', 'panel.terminal': 'terminal', 'panel.files': 'files', 'panel.diff': 'diff',
    'palette.open': 'search', 'settings.phone': 'phone', 'settings.labs': 'labs', 'settings.profiles': 'agents-panel',
  } as Readonly<Record<string, SignalFeature>>,
  copy: {
    /** The one quiet line, shown once after first run and once after updating. */
    noticeTitle: 'Anonymous usage counts',
    noticeBody: 'This app sends anonymous usage counts once a day: which features are used and how often, never your chats, files or names. Turn it off in Settings > Data and privacy.',
    noticeAction: 'Settings',
    switchLabel: 'Send anonymous usage counts',
    switchHelp: 'Counts of which features are used, once a day. Never chats, files, names or paths.',
    seeLink: 'See exactly what is sent',
    seeHide: 'Hide',
    seeNone: 'Nothing is pending yet today.',
    seeOff: 'Off: nothing is sent.',
    seeIntro: 'This is the document for today, as it would be sent:',
    labDescription: 'Sends one small document of anonymous usage counts a day to the IDX website. Never content.',
    labWrites: 'Writes signals.json in the IDX data folder (a random install id and the day\'s counts). Sends one HTTPS request a day. Off by DO_NOT_TRACK=1 or IDX_SIGNALS=0.',
  },
} as const;
