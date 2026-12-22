import type { CSSProperties } from 'react';
import { ATTENTION, CHAT_TERMINAL, keysFor, RENDERER, RESTART_RESUME } from '#config';
import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useSessionActions } from '../store/sessionActions';
import { Button, Tooltip } from '../ui';
import { useShortcuts } from '../keys/shortcuts';
import { useActions, useIdx } from '../store/context';
import type { TerminalTab } from '../store/store';
import { TerminalView } from '../terminal/TerminalView';
import { StartFailure } from '../startfailure/StartFailure';
import { markWorking } from '../startfailure/failedStarts';
import { usePrefs } from '../theme/prefs';
import { useAttentionFlash, useChatAttention, WaitingChip } from './TerminalAttention';
import { chatTerminalTab } from './chatTerminalTab';
import { chatTerminalToggle } from './chatTerminalToggle';
import { useOpenInTerminalConfirm } from './OpenInTerminalConfirm';
import { AccountChip } from '../composer/switcher/AccountChip';
import { switcherScope } from '../composer/switcher/ModelSwitcher';

export { chatTerminalTab };

export function useChatTerminalTab(projectId: string | null, sessionId: string | null): TerminalTab | undefined {
  return useIdx((s) => chatTerminalTab(s, projectId, sessionId));
}

/**
 * ticket 422: a terminal chat cut off by a restart: one quiet line above its terminal. Continue resumes the CLI in this tab (when it came back
 * as a plain shell) and types the restart note once; Antigravity is only resumed (the app never types into it). Dismiss drops the mark.
 */
function RestartedBanner({ sessionId, agy, hookless }: { sessionId: string; agy: boolean; hookless: boolean }) {
  const sa = useSessionActions();
  const [busy, setBusy] = useState(false);
  const mark = useIdx((s) => s.sessions[sessionId]?.restartInterrupt);
  if (!mark) return null;
  const run = (go: () => Promise<unknown>) => { setBusy(true); void go().finally(() => setBusy(false)); };
  return (
    <div data-notice="restarted" data-testid="restarted-banner" className="mb-2 flex min-h-control-xs flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <RotateCcw aria-hidden className="size-icon-sm shrink-0" />
      <span>{hookless ? RESTART_RESUME.copy.hooklessRow : RESTART_RESUME.copy.terminalBanner}</span>
      <span className="hidden sm:inline">· {agy ? RESTART_RESUME.copy.terminalAgy : hookless ? RESTART_RESUME.copy.hooklessDetail : mark.held ? RESTART_RESUME.copy.held[mark.held] : RESTART_RESUME.copy.rowDetail}</span>
      <span className="flex items-center gap-1">
        <Button size="sm" variant="quiet" disabled={busy} data-action="continue-restart" onClick={() => run(() => sa.continueAfterRestart(sessionId))}>{agy ? RESTART_RESUME.copy.terminalAgyLabel : hookless ? RESTART_RESUME.copy.continue : RESTART_RESUME.copy.terminalContinue}</Button>
        <Button size="sm" variant="quiet" disabled={busy} data-action="dismiss-restart" onClick={() => run(() => sa.dismissRestart(sessionId))}>{RESTART_RESUME.copy.dismiss}</Button>
      </span>
    </div>
  );
}

/** ticket 115: the real `claude` CLI, full size in the chat column (same PTY, scrollback and restore as any terminal tab). */
export function ChatTerminal({ projectId, tab }: { projectId: string; tab: TerminalTab }) {
  const cwd = useIdx((s) => s.projects[projectId]?.path ?? '');
  const autoResumePref = usePrefs((p) => p.autoResumeClaude);
  const actions = useActions();
  const sessionId = tab.launch?.type === 'claude-handoff' ? tab.launch.sessionId : undefined;
  const attention = useChatAttention(sessionId);
  const agy = useIdx((s) => (sessionId ? s.sessions[sessionId]?.providerSessionId?.startsWith('agy:') === true : false));
  const flash = useAttentionFlash(attention);
  const session = useIdx((s) => (sessionId ? s.sessions[sessionId] : undefined));
  // Only a Claude terminal chat resumes its CLI when the tab is shown. Gemini, Grok and Cursor have no hooks;
  // the shell stays in the project folder until Continue.
  const autoResume = autoResumePref && session?.kind === 'claude';
  const hookless = session !== undefined && session.kind !== 'claude' && !agy;
  // ticket 1840: the way back asks first while the chat is busy (the same guard as the header switch).
  const guard = useOpenInTerminalConfirm();
  const back = () => { if (sessionId) guard.confirmSwitch(sessionId, () => void actions.returnToChat(sessionId)); };
  // ticket 1840: the header's Chat | Terminal switch is the way back; a second button only where the header has no switch (a popped-out window, Antigravity).
  const inViewWindow = useIdx((s) => s.windowKind === 'view');
  const headerSwitch = session !== undefined && chatTerminalToggle({ ...session, handedOff: true }, { inViewWindow }).state !== 'hidden';
  // Ticket 1669: the CLI typed into this tab is starting until its hooks report from it; with no report in time, the failure screen.
  const agent = session?.handoff?.terminalId === tab.id ? session.handoff.agent : undefined;
  const cliName = CHAT_TERMINAL.name[session?.kind ?? 'claude'] ?? CHAT_TERMINAL.name.claude!;
  const [retrying, setRetrying] = useState(false);
  const restart = sessionId ? async () => { await actions.returnToChat(sessionId); actions.closeTerminal(projectId, tab.id); await actions.openChatTerminal(sessionId); } : undefined;
  useShortcuts({ 'chat.back': back }, sessionId !== undefined);
  const open = { projectId, cwd, ...RENDERER.terminalInitial, ...(tab.launch ? { launch: tab.launch } : {}), ...(tab.restored ? { restore: true } : {}) };
  return (
    <div data-testid="chat-terminal" data-terminal-id={tab.id} data-attention={attention ?? undefined} data-attn-flash={flash ?? undefined}
      style={{ '--attn-flash-ms': `${ATTENTION.flashMs}ms` } as CSSProperties} className="attn-flash relative flex min-h-0 flex-1 flex-col bg-well p-3">
      {sessionId && (!headerSwitch || session?.kind === 'claude') ? (
        <div className="mb-2 flex items-center justify-between gap-2">
          {headerSwitch ? <span /> : <Tooltip label="Back to chat" keys={keysFor('chat.back')}><Button size="sm" variant="quiet" data-action="back-to-chat" onClick={back}>Back to chat</Button></Tooltip>}
          {/* ticket 1652: the chat view's own account control; only a Claude terminal chat can move to another Claude account. */}
          {session?.kind === 'claude' ? <AccountChip scope={switcherScope(sessionId, projectId)} /> : null}
        </div>
      ) : null}
      {guard.dialog}
      {sessionId ? <RestartedBanner sessionId={sessionId} agy={agy} hookless={hookless} /> : null}
      {agent === 'starting' ? <div role="status" data-testid="terminal-agent-starting" className="mb-2 text-xs text-muted-foreground">{CHAT_TERMINAL.agentStart.starting(cliName)}</div> : null}
      {attention ? <WaitingChip terminalId={tab.id} kind={attention} /> : null}
      {/* Mount with the front chat. A lazy view can unmount before terminal.open, so the handoff never gets a terminal id. xterm stays behind createLazyRegistry, same as dev. */}
      <TerminalView key={tab.id} terminalId={tab.id} open={open} visible autoResume={autoResume}
        onReady={() => { if (sessionId && session) markWorking({ sessionId, profileId: session.profileId, surface: 'terminal', mode: session.permissionMode ?? null }); }}
        restart={restart}
        renderFailure={(f) => <StartFailure sessionId={sessionId ?? null} message={f.message} kind={f.kind} surface="terminal" onRetry={f.retry} retrying={f.retrying} />}
        {...(sessionId ? { recovery: { startOver: () => actions.startChatOver(sessionId), backToChat: back } } : {})} />
      {agent === 'failed' && restart ? (
        <div data-testid="terminal-agent-failed" className="absolute inset-0 flex flex-col items-center justify-center gap-3 overflow-auto bg-background">
          <StartFailure sessionId={sessionId ?? null} surface="terminal" retrying={retrying}
            message={session?.handoff?.agentWhy ?? CHAT_TERMINAL.agentStart.failed(cliName, Math.round(CHAT_TERMINAL.agentStart.startWaitMs / 1000))}
            onRetry={() => { setRetrying(true); void restart().finally(() => setRetrying(false)); }} />
          {session?.handoff?.agentLastLine ? (
            <div data-testid="terminal-agent-lastline" className="max-w-prose px-4 text-xs">
              <div className="mb-1 text-muted-foreground">{CHAT_TERMINAL.agentStart.lastLineLabel}</div>
              <pre className="select-text whitespace-pre-wrap rounded bg-well p-2 font-mono [overflow-wrap:anywhere]">{session.handoff.agentLastLine}</pre>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
