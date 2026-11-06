/** IDX-1045: the command board. Words only. */
export const COCKPIT = {
  nav: 'Board',
  palette: 'Open the board',
  title: 'Board',
  lead: 'Every chat that is working or waiting, across projects.',
  lanes: { needs: 'Needs you', working: 'Working', quiet: 'Settled' },
  empty: { needs: 'Nothing is waiting.', working: 'Nothing is running.', quiet: 'No settled chats in this window.' },
  keys: 'J and K move. Return opens the chat. H copies a handoff. S shows the summary.',
  open: 'Open chat',
  handoff: 'Copy handoff',
  handoffDone: 'Copied',
  summary: 'Summary',
  timeline: 'Beats',
  context: 'Context',
  usage: 'This chat',
  ambient: { needs: 'waiting', working: 'working', quiet: 'settled' },
} as const;
