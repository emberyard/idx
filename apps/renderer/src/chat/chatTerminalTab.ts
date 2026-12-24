import { VIEWER } from '@idx/protocol/config-viewer';
import { canStartInTerminal, isAntigravity } from '../store/profiles';
import { EMPTY_TERMINALS, type IdxState, type TerminalTab } from '../store/store';

/** ticket 115: the terminal tab that shows this chat in the chat column (its `claude` holds the conversation), if any. */
export function chatTerminalTab(s: IdxState, projectId: string | null, sessionId: string | null): TerminalTab | undefined {
  if (!projectId || !sessionId) return undefined;
  return (s.terminals[projectId] ?? EMPTY_TERMINALS).find((t) => t.inChat === true && t.launch?.type === 'claude-handoff' && t.launch.sessionId === sessionId);
}

/** ticket 1917: why the chat in front has no message box to put a note or a picture in (null = it has one). */
export function noMessageBoxReason(s: IdxState, projectId: string | null, sessionId: string | null): string | null {
  const session = sessionId ? s.sessions[sessionId] : undefined;
  const profile = s.profiles.find((p) => p.id === (sessionId ? session?.profileId : s.draft.profileId));
  if (profile && isAntigravity(profile) && (!sessionId || session?.kind === 'gemini')) return VIEWER.copy.askInAntigravity;
  if (chatTerminalTab(s, projectId, sessionId)) return VIEWER.copy.askInTerminal;
  if (!sessionId && projectId && s.draft.surface === 'terminal' && canStartInTerminal(profile)) return VIEWER.copy.askInTerminal;
  return null;
}
