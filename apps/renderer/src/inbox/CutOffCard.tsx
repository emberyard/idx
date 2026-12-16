import { RESTART_RESUME } from '#config';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { isQuickChat, projectLabel, sessionLabel } from '../store/selectors';
import { useSessionActions } from '../store/sessionActions';
import { Button, Card } from '../ui';
import { CliMark } from '../ui/CliMark';
import { clockOf, type CutOffRow, outcomeText, useCutOff } from './cutOff';

const C = RESTART_RESUME.cutOff;

function Row({ row, onDismiss }: { row: CutOffRow; onDismiss(): void }) {
  const actions = useActions();
  const sa = useSessionActions();
  const [busy, setBusy] = useState(false);
  const session = useIdx((s) => s.sessions[row.sessionId]);
  const project = useIdx((s) => (session ? s.projects[session.projectId] : undefined));
  if (!session) return null;
  const place = project ? (isQuickChat(project) ? '' : projectLabel(project)) : '';
  const canContinue = (row.outcome === 'held' || row.outcome === 'pending') && session.restartInterrupt !== undefined;
  const tone = row.outcome === 'asking' ? 'text-attn-text' : row.outcome === 'carried' ? 'text-ok-text' : 'text-muted-foreground';
  return (
    <li data-testid="cutoff-row" data-session={row.sessionId} data-outcome={row.outcome} className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-overlay-selected/60">
      <button type="button" data-testid="cutoff-open" onClick={() => { void actions.openChat(session.projectId, row.sessionId); }} className="flex min-w-0 flex-1 flex-col items-start text-left">
        <span className="flex min-w-0 max-w-full items-baseline gap-2">
          {place ? <span className="type-meta shrink-0 text-muted-foreground">{place}</span> : null}
          <span className="truncate font-medium">{sessionLabel(session)}</span>
          <CliMark session={session} always surface="panel" />
        </span>
        <span data-testid="cutoff-outcome" className={cn('type-meta', tone)}>{outcomeText(row)}</span>
      </button>
      {canContinue ? (
        <Button size="sm" variant="quiet" data-testid="cutoff-continue" disabled={busy} onClick={() => { setBusy(true); void sa.continueAfterRestart(row.sessionId).finally(() => setBusy(false)); }}>{C.continue}</Button>
      ) : null}
      <Button size="sm" variant="quiet" data-testid="cutoff-dismiss" onClick={onDismiss}>{C.dismiss}</Button>
    </li>
  );
}

/**
 * IDX-1765: the top of Home after a restart cut chats off: one row per main chat that was working or waiting on the person, what happened to it, Continue where
 * it did not carry on, Dismiss per row and for all. Nothing renders when the list is empty (or dismissed); a later restart replaces it.
 */
export function CutOffCard() {
  const { at, rows, dismiss } = useCutOff();
  if (rows.length === 0) return null;
  const shown = rows.slice(0, C.maxRows);
  return (
    <Card role="region" aria-label={C.title} data-testid="cutoff-card" className="flex flex-col gap-1">
      <div className="flex items-center gap-2 px-2">
        <h2 className="card-title text-foreground">{C.title}</h2>
        {at !== null ? <span data-testid="cutoff-time" className="type-caption text-muted-foreground">{clockOf(at)}</span> : null}
        <Button size="sm" variant="quiet" data-testid="cutoff-dismiss-all" className="ml-auto" onClick={() => dismiss()}>{C.dismissAll}</Button>
      </div>
      <ul className="flex flex-col">
        {shown.map((r) => <Row key={r.sessionId} row={r} onDismiss={() => dismiss(r.sessionId)} />)}
      </ul>
      {rows.length > shown.length ? <p className="px-2 type-meta text-muted-foreground">{C.more(rows.length - shown.length)}</p> : null}
    </Card>
  );
}
