/**
 * Words for the Info page beside the chat. It answers one question: what is going on in this chat.
 * The side panel keeps its icon buttons; the first one is named Info.
 */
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
