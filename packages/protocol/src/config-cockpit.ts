/** IDX-1045: the command board. Words only. */
export const COCKPIT = {
  nav: 'Board',
  palette: 'Open the board',
  title: 'Board',
  lead: 'Every chat that is working or waiting, across projects.',
  lanes: { needs: 'Needs you', working: 'Working', quiet: 'Settled' },
  empty: { needs: 'Nothing is waiting.', working: 'Nothing is running.', quiet: 'No settled chats in this window.' },
  keys: 'J K move · Return opens · H copies · 1 waiting · 2 working · 3 settled · 0 all',
  compacting: 'Compacting this chat.',
  retrying: 'Retrying.',
  caughtUp: 'Nothing is waiting.',
  caughtUpMore: 'Working and settled chats are the other tabs.',
  jumpWorking: 'Show what is still running',
  jumpSettled: 'Show settled chats',
  letter: 'Handoff',
  scopes: { needs: 'Waiting', working: 'Working', quiet: 'Settled', all: 'All' },
  open: 'Open chat',
  start: 'New chat',
  handoff: 'Copy handoff',
  handoffDone: 'Copied',
  handoffFail: 'Could not copy',
  summary: 'Summary',
  timeline: 'Beats',
  context: 'Context',
  usage: 'This chat',
  ambient: { needs: 'waiting', working: 'working', quiet: 'settled' },
  /** Two columns once the window is at least this wide. */
  wideMinPx: 1800,
  /** How long "Copied" stays on the handoff button. */
  copiedMs: 1600,
  /** A waiting reason is cut to this many characters. */
  reasonChars: 180,
} as const;

/** Durations and caps for the board. Kept out of the view so the literal guard stays quiet. */
export const COCKPIT_TIME = {
  copyMs: 1600,
  secondMs: 1000,
  minuteS: 60,
  hourCap: 36,
  dayH: 24,
  reasonChars: 180,
  widePx: 1800,
} as const;
