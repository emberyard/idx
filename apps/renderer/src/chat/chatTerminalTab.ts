import { EMPTY_TERMINALS, type IdxState, type TerminalTab } from '../store/store';

/** ticket 115: the terminal tab that shows this chat in the chat column (its `claude` holds the conversation), if any. */
export function chatTerminalTab(s: IdxState, projectId: string | null, sessionId: string | null): TerminalTab | undefined {
  if (!projectId || !sessionId) return undefined;
  return (s.terminals[projectId] ?? EMPTY_TERMINALS).find((t) => t.inChat === true && t.launch?.type === 'claude-handoff' && t.launch.sessionId === sessionId);
}
