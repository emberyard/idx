import { plainError } from '../lib/plainError';
import { Truncate } from '../ui/Truncate';
import { useEffect, useState } from 'react';
import { TERMINAL_CONVERSATION } from '#config';
import type { RpcMap } from '../host/rpc';
import { formatBytes } from '../lib/format';
import { useClient } from '../store/context';
import { Button, Dialog } from '../ui';

export type FoundConversations = RpcMap['session.terminalConversations']['result'];

/** Ticket 1977: asked when the chat menu opens, so its repair entry is there only when it can help. */
export function useTerminalConversations(sessionId: string, ask: boolean): FoundConversations | null {
  const client = useClient();
  const [found, setFound] = useState<{ id: string; value: FoundConversations } | null>(null);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    void client.call('session.terminalConversations', { sessionId }).then((value) => { if (live) setFound({ id: sessionId, value }); }, () => undefined);
    return () => { live = false; };
  }, [client, sessionId, ask]);
  return found?.id === sessionId ? found.value : null;
}

export function TerminalConversationsDialog({ sessionId, found, onClose }: { sessionId: string; found: FoundConversations; onClose: () => void }) {
  const client = useClient();
  const [error, setError] = useState<string | null>(null);
  const use = (providerSessionId?: string) => client.call('session.useConversation', { sessionId, ...(providerSessionId ? { providerSessionId } : {}) }).then(
    () => onClose(),
    (e: unknown) => setError(plainError(e, TERMINAL_CONVERSATION.copy.failed)),
  );
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title={TERMINAL_CONVERSATION.copy.title} description={TERMINAL_CONVERSATION.copy.description}>
      {found.current ? (
        <div className="px-4 pt-4">
          <Button size="sm" variant="primary" data-testid="terminal-conversations-keep" onClick={() => void use(found.current)}>{TERMINAL_CONVERSATION.copy.keep}</Button>
        </div>
      ) : null}
      <ul data-testid="terminal-conversations" className="flex max-h-96 flex-col gap-1 overflow-y-auto p-4">
        {found.items.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3">
            <span className="min-w-0">
              <Truncate className="block text-sm" text={c.words || TERMINAL_CONVERSATION.copy.unnamed(formatBytes(c.bytes))} />
              <span className="block text-xs text-muted-foreground">{new Date(c.startedAt).toLocaleString()}</span>
            </span>
            <Button size="sm" variant="secondary" onClick={() => void use(c.id)}>{TERMINAL_CONVERSATION.copy.use}</Button>
          </li>
        ))}
      </ul>
      {found.current ? null : (
        <div className="flex justify-end px-4 pb-4">
          <Button size="sm" variant="quiet" data-testid="terminal-conversations-new" onClick={() => void use()}>{TERMINAL_CONVERSATION.copy.startNew}</Button>
        </div>
      )}
      {error ? <p role="alert" className="px-4 pb-4 text-sm text-muted-foreground">{error}</p> : null}
    </Dialog>
  );
}
