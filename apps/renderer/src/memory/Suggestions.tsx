import { CircleAlert } from 'lucide-react';
import { APP_MEMORY } from '#config';
import { useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, Segmented } from '../ui';

/**
 * Lines found at the end of a chat. Nothing is stored until the person saves one.
 * A missing answer (an older host, a test double) draws nothing, so the chat still renders.
 */
export function MemorySuggestions({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const actions = useActions();
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const tick = useIdx((s) => s.memoryTick);
  const pending = useAsync(
    () => client.call('memory.pending', { sessionId }).catch(() => null),
    [sessionId, tick],
  );
  const [scope, setScope] = useState<'you' | 'project'>(projectId ? 'project' : 'you');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = pending.data?.suggestions ?? [];
  if (rows.length === 0) return null;

  const decide = async (accept: string[], reject: string[]) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.call('memory.decide', { sessionId, accept, reject, scope });
      actions.touchMemory();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <section data-testid="memory-suggestions" className="mx-auto mt-3 w-full max-w-reading rounded-lg border border-border px-4 py-3">
      <h2 className="header-title">{APP_MEMORY.copy.suggestionsTitle}</h2>
      <p className="mt-0.5 type-meta text-muted-foreground">{APP_MEMORY.copy.suggestionsHelp}</p>
      <div className="mt-2">
        <Segmented label={APP_MEMORY.copy.pageTitle} size="sm" value={scope} onValueChange={setScope} options={[
          { value: 'you', label: APP_MEMORY.scope.you },
          { value: 'project', label: APP_MEMORY.scope.project, disabled: !projectId },
        ]} />
      </div>
      <ul className="mt-2 flex flex-col">
        {rows.map((row) => (
          <li key={row.id} data-testid={`memory-suggestion-${row.id}`} className="flex items-start gap-3 border-t border-border py-2 first:border-t-0">
            <p className="min-w-0 flex-1 type-ui text-foreground">{row.text}</p>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void decide([row.id], [])}>{APP_MEMORY.copy.accept}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void decide([], [row.id])}>{APP_MEMORY.copy.reject}</Button>
          </li>
        ))}
      </ul>
      {rows.length > 1 ? (
        <div className="mt-1 flex justify-end gap-2">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void decide([], rows.map((r) => r.id))}>{APP_MEMORY.copy.rejectAll}</Button>
          <Button size="sm" disabled={busy} onClick={() => void decide(rows.map((r) => r.id), [])}>{APP_MEMORY.copy.acceptAll}</Button>
        </div>
      ) : null}
      {error ? <p className="mt-1 flex items-center gap-1 type-meta text-danger-text" role="alert"><CircleAlert aria-hidden className="size-icon-sm shrink-0" />{error}</p> : null}
    </section>
  );
}
