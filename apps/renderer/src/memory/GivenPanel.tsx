import { APP_MEMORY } from '#config';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { Button } from '../ui';

/** Exactly what this chat was handed. Read from the host after the chat started. */
export function GivenPanel({ sessionId, started }: { sessionId: string; started: boolean }) {
  const client = useClient();
  const actions = useActions();
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const read = useAsync(() => client.call('memory.given', { sessionId }), [sessionId]);
  const given = read.data ?? null;
  const failed = read.status === 'error';

  let lead: string = APP_MEMORY.copy.givenEmpty;
  if (failed) lead = read.error ?? APP_MEMORY.copy.givenUnread;
  else if (read.status === 'loading' && read.data === null) lead = '';
  else if (!given) lead = started ? APP_MEMORY.copy.givenUnread : APP_MEMORY.copy.givenPending;
  else if (given.channel === 'none') lead = APP_MEMORY.copy.givenNone;
  else if (!given.text.trim() && given.itemIds.length === 0) lead = APP_MEMORY.copy.givenEmpty;
  else if (given.channel === 'system-prompt') lead = APP_MEMORY.copy.givenSystem;
  else lead = APP_MEMORY.copy.givenPreface;

  return (
    <div data-testid="given-panel" className="flex flex-col gap-3 px-3 py-3">
      <p className="type-meta text-muted-foreground">{lead}</p>
      {given && given.text.trim() ? (
        <pre className="whitespace-pre-wrap break-words rounded-lg border border-border px-3 py-2 type-meta text-foreground">{given.text}</pre>
      ) : null}
      {given && given.itemIds.length > 0 ? (
        <p className="type-caption text-muted-foreground">{APP_MEMORY.copy.givenNotes}: {given.itemIds.join(', ')}</p>
      ) : null}
      {given && given.instructions.length > 0 ? (
        <ul className="flex flex-col border-t border-border">
          {given.instructions.map((row) => (
            <li key={`${row.scope}:${row.path}`} className="border-b border-border py-2 last:border-b-0">
              <p className="type-ui text-foreground">{row.path}</p>
              <p className="type-caption text-muted-foreground">{howLine(row.how)}</p>
            </li>
          ))}
        </ul>
      ) : null}
      <Button size="sm" variant="secondary" className="self-start" onClick={() => actions.openMemory(projectId ? 'project' : 'you')}>{APP_MEMORY.copy.openPage}</Button>
    </div>
  );
}

function howLine(how: string): string {
  if (how === 'loaded-by-agent') return APP_MEMORY.copy.loadedByAgent;
  if (how === 'too-large') return APP_MEMORY.copy.tooLarge;
  if (how === 'unreadable') return APP_MEMORY.copy.unreadable;
  return APP_MEMORY.copy.instructionsHelp;
}
