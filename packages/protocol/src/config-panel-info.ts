/**
 * Words for the side panel's tab row and the Info page beside the chat.
 * The row is Files, Browser, Changes, Terminal, Info, then restore and close.
 * Info answers one question: what is going on in this chat.
 */
export const PANEL_ROW = {
  /** Accessible name of the word row. */
  row: 'Panel',
  /** The last tab. One name everywhere this column is labeled. */
  info: 'Info',
  order: ['files', 'browser', 'diff', 'terminal', 'info'] as const,
} as const;

export const INFO_PAGE = {
  label: 'Info',
  /** The column when no chat is open. */
  empty: 'Open a chat to see what is going on.',
  sections: {
    context: 'Context',
    agents: 'Agents',
    memory: 'Memory',
    loaded: 'Loaded by the agent',
    timeline: 'Timeline',
  },
  /** Lines of memory saved since the last message, with those lines under it. */
  linesAdded: (n: number): string => (n === 1 ? '1 line added' : `${n} lines added`),
} as const;
