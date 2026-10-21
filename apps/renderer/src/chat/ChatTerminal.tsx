import { RENDERER } from '#config';
import { useActions, useIdx } from '../store/context';
import { EMPTY_TERMINALS, type IdxState, type TerminalTab } from '../store/store';
import { TerminalView } from '../terminal';
import { usePrefs } from '../theme/prefs';

/** ticket 115: the terminal tab that shows this chat in the chat column (its `claude` holds the conversation), if any. */
export function chatTerminalTab(s: IdxState, projectId: string | null, sessionId: string | null): TerminalTab | undefined {
  if (!projectId || !sessionId) return undefined;
  return (s.terminals[projectId] ?? EMPTY_TERMINALS).find((t) => t.inChat === true && t.launch?.type === 'claude-handoff' && t.launch.sessionId === sessionId);
}

export function useChatTerminalTab(projectId: string | null, sessionId: string | null): TerminalTab | undefined {
  return useIdx((s) => chatTerminalTab(s, projectId, sessionId));
}

/** ticket 115: the real `claude` CLI, full size in the chat column (same PTY, scrollback and restore as any terminal tab). */
export function ChatTerminal({ projectId, tab }: { projectId: string; tab: TerminalTab }) {
  const cwd = useIdx((s) => s.projects[projectId]?.path ?? '');
  const autoResume = usePrefs((p) => p.autoResumeClaude);
  const actions = useActions();
  const sessionId = tab.launch?.type === 'claude-handoff' ? tab.launch.sessionId : undefined;
  const open = { projectId, cwd, ...RENDERER.terminalInitial, ...(tab.launch ? { launch: tab.launch } : {}), ...(tab.restored ? { restore: true } : {}) };
  return (
    <div data-testid="chat-terminal" data-terminal-id={tab.id} className="relative flex min-h-0 flex-1 flex-col bg-well p-3">
      <TerminalView key={tab.id} terminalId={tab.id} open={open} visible autoResume={autoResume}
        {...(sessionId ? { recovery: { startOver: () => actions.startChatOver(sessionId) } } : {})} />
    </div>
  );
}
