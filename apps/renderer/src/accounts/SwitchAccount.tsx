import { CAPABILITY_COPY, CHAT_TERMINAL } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import type { Profile } from '../host/rpc';
import { latestContext } from '../chat/timeline';
import { EMPTY_MESSAGES } from '../store/store';
import { useActions, useClient, useIdx } from '../store/context';
import { consentedIn, isMetered } from '../store/profiles';
import { isChatWaiting } from '../store/needsYou';
import { Button, Dialog } from '../ui';
import { isClaudeToOtherClaude, switchContextLine, switchLines } from './capabilities';
import { useForkTo } from '../chat/ForkToCli';
import { MeteredConfirm } from './parts';

/**
 * ticket 288 the one way a chat moves to another account: a short warning first (billing, features that go away, what changes about
 * limits, where the history lives, a slower first reply), then the metered confirm if the target bills per token, then the switch.
 * Always the person's press; nothing here is ever called by a limit or a timer.
 */
export function useSwitchFlow(sessionId: string | null): { ask(to: Profile): void; dialogs: ReactNode } {
  const actions = useActions();
  const session = useIdx((s) => (sessionId ? s.sessions[sessionId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const [warning, setWarning] = useState<Profile | null>(null);
  const [confirming, setConfirming] = useState<Profile | null>(null);
  const from = profiles.find((p) => p.id === session?.profileId);
  const client = useClient();
  // Ticket 1649: the chat's own context reading and, once asked, the target account's window for the chat's model (only when its list states one).
  const used = useIdx((s) => (sessionId ? latestContext(s.messages[sessionId] ?? EMPTY_MESSAGES)?.usedTokens : undefined));
  const [targetWindow, setTargetWindow] = useState<number | undefined>(undefined);
  const model = session?.model;
  useEffect(() => {
    setTargetWindow(undefined);
    if (!warning || !model) return;
    let live = true;
    void client.call('account.models', { id: warning.id }).then((r) => {
      if (!live) return;
      const row = r.models.find((m) => m.value === model || m.resolvedModel === model);
      setTargetWindow(row?.facts?.contextTokens);
    }, () => undefined);
    return () => { live = false; };
  }, [client, warning, model]);
  // ticket 1652: a Claude terminal chat does not switch while its turn runs or it waits on the person (the host refuses it too).
  const waiting = useIdx((s) => (sessionId ? isChatWaiting(s, sessionId) : false));
  const busyInTerminal = session?.handoff !== undefined && session.kind === 'claude' && (session.status === 'working' || waiting);
  const stopsTurn = session !== undefined && session.handoff === undefined && (session.status === 'working' || waiting);
  const contextLine = warning ? switchContextLine(used, targetWindow, warning.label) : null;
  const proceed = (p: Profile) => {
    if (!session || !sessionId) return;
    if (isMetered(p) && !consentedIn(p, session.projectId)) { setConfirming(p); return; }
    void actions.setSessionAccount(sessionId, p.id);
  };
  const dialogs = (
    <>
      {warning && from ? (
        <Dialog open onOpenChange={(o) => { if (!o) setWarning(null); }} title={CAPABILITY_COPY.switch.title(from.label, warning.label)}>
          <div className="flex flex-col gap-3 p-4">
            <ul data-testid="switch-warning" className="flex list-disc flex-col gap-1 pl-4 text-sm">
              {[...switchLines(from, warning, used), ...(contextLine ? [contextLine] : []), ...(busyInTerminal ? [CHAT_TERMINAL.accountSwitch.busy] : []), ...(stopsTurn ? [CAPABILITY_COPY.switch.stopsTurn] : [])].map((l) => <li key={l}>{l}</li>)}
            </ul>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setWarning(null)}>{CAPABILITY_COPY.switch.cancel}</Button>
              {sessionId && isClaudeToOtherClaude(from, warning) && used !== undefined && used > CAPABILITY_COPY.switch.handoffAboveTokens ? (
                <Button variant="secondary" data-testid="switch-handoff" onClick={() => { const p = warning; setWarning(null); useForkTo.getState().open(sessionId, { handoff: true, profileId: p.id }); }}>{CAPABILITY_COPY.switch.handoff}</Button>
              ) : null}
              <Button variant="primary" disabled={busyInTerminal} onClick={() => { const p = warning; setWarning(null); proceed(p); }}>{CAPABILITY_COPY.switch.confirm}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
      <MeteredConfirm account={confirming} open={confirming !== null} onCancel={() => setConfirming(null)}
        onConfirm={() => { const p = confirming; setConfirming(null); if (p && sessionId) void actions.setSessionAccount(sessionId, p.id, true); }} />
    </>
  );
  return { ask: setWarning, dialogs };
}
