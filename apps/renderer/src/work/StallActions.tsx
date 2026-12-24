import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import { useStopChat } from '../chat/stopChat';
import type { NeedsYouEntry } from '../store/attention';
import { useActions, useClient, useIdxStore } from '../store/context';
import { Button, toast } from '../ui';

const S = WORK_COLUMN.copy.stall;

/**
 * ticket 1923: the next steps of a chat that stopped quietly, on its Needs you row and on Home alike. A silent turn: Check on it (one short
 * message into the chat), Wait, Stop. A message that did not go: Send, Edit (back into that chat's box, after anything typed), Discard.
 */
export function StallActions({ entry, className }: { entry: NeedsYouEntry; className?: string }) {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const stop = useStopChat();
  const { sessionId, projectId, waiting } = entry;
  if (waiting.cause !== 'quiet' && waiting.cause !== 'unsent') return null;
  const hush = (): void => store.setState((s) => { const { [sessionId]: _said, ...quiet } = s.quiet; return { quiet }; });
  const failed = (): string | undefined => store.getState().outgoing[sessionId]?.find((o) => o.state === 'failed')?.id;
  // ticket 1959: a message the host holds paused has its own Resume, Edit and Remove in the chat: the row only opens it.
  if (waiting.cause === 'unsent' && failed() === undefined) return null;
  const act = (run: (id: string) => void) => (): void => { const id = failed(); if (id !== undefined) run(id); };
  const steps = waiting.cause === 'quiet' ? [
    { id: 'check', label: S.checkOn, run: () => { hush(); void client.call('session.send', { sessionId, text: S.checkMessage, attachments: [] }).catch((e: unknown) => toast({ title: S.failed, description: e instanceof Error ? e.message : String(e), tone: 'error' })); } },
    { id: 'wait', label: S.wait, hint: S.waitHint, run: () => { hush(); void client.call('supervisor.wait', { sessionId }).catch(() => toast({ title: S.failed, tone: 'error' })); } },
    { id: 'stop', label: S.stop, run: () => void stop(sessionId) },
  ] : [
    { id: 'send', label: S.send, run: act((id) => void actions.retryOutgoing(sessionId, id)) },
    { id: 'edit', label: S.edit, run: act((id) => void actions.openChat(projectId, sessionId).then(() => actions.editOutgoing(sessionId, id))) },
    { id: 'discard', label: S.discard, run: act((id) => actions.discardOutgoing(sessionId, id)) },
  ];
  return (
    <div data-stall={waiting.cause} className={className ?? 'flex flex-wrap items-center justify-end gap-1'}>
      {steps.map((x, i) => <Button key={x.id} size="sm" variant={i === 0 ? 'secondary' : 'quiet'} data-testid={`stall-${x.id}`} {...('hint' in x ? { 'aria-description': x.hint } : {})} onClick={x.run}>{x.label}</Button>)}
    </div>
  );
}
