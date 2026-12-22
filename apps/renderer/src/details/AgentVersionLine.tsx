import { AGENT_UPDATES } from '#config';
import { useCallback, useEffect, useState } from 'react';
import type { RunningVersion } from '../host/rpc';
import { useClient } from '../store/context';
import { useChatAttention } from '../store/attention';
import { Button, toast } from '../ui';
import { useResync } from '../store/resync';

/** ticket 1567: whether to show the line, and whether its Restart now is offered. Pure; unknown (null) shows nothing. */
export function versionLineFacts(v: RunningVersion | null, working: boolean): { text: string; canRestart: boolean } | null {
  if (!v || !v.agent || !v.started || !v.newer) return null;
  const words = AGENT_UPDATES.running;
  const base = words.line(v.agent, v.started, v.newer);
  return working ? { text: `${base} ${words.restartsLater}`, canRestart: false } : { text: base, canRestart: true };
}

/**
 * ticket 1567: one quiet line in Details when this chat's CLI runs an older version than the one installed now. Never amber, never a
 * notification. Restart now is the ordinary stop-then-resume of the same conversation and is offered only while the chat is idle; nothing
 * restarts by itself.
 */
export function AgentVersionLine({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const attention = useChatAttention(sessionId);
  const [info, setInfo] = useState<RunningVersion | null>(null);
  const [busy, setBusy] = useState(false);
  const sync = useResync('agent-version');
  const read = useCallback(() => {
    client.call('session.runningVersion', { sessionId }).then(setInfo, () => setInfo(null));
  }, [client, sessionId, sync]);
  useEffect(() => {
    read();
    const offUpdates = client.on('agentUpdates.changed', read);
    const offLive = client.on('session.event', (e) => { if (e.sessionId === sessionId && e.type === 'live') read(); });
    return () => { offUpdates(); offLive(); };
  }, [client, sessionId, read]);
  const working = attention.state === 'running' || attention.state === 'needs_you';
  const facts = versionLineFacts(info, working);
  if (!facts) return null;
  const restart = async (): Promise<void> => {
    setBusy(true);
    try {
      const r = await client.call('session.release', { sessionId });
      if (!r.stopped) throw new Error(r.reason ?? 'busy');
      await client.call('session.resume', { sessionId });
    } catch {
      toast({ title: AGENT_UPDATES.running.restartFailed, tone: 'error' });
    } finally { setBusy(false); read(); }
  };
  return (
    <div data-testid="agent-version-line" className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1">{facts.text}</span>
      {facts.canRestart ? <Button size="sm" variant="quiet" disabled={busy} data-testid="agent-version-restart" onClick={() => void restart()}>{busy ? AGENT_UPDATES.running.restarting : AGENT_UPDATES.running.restartNow}</Button> : null}
    </div>
  );
}
