import { RESTART_RESUME, WORDS } from '#config';
import { X } from 'lucide-react';
import { useState } from 'react';
import { RowMark } from '../sidebar/marks';
import { useIdx } from '../store/context';
import { useSessionActions } from '../store/sessionActions';
import { Button } from '../ui';
import { BARE_BUTTON, CARD_BUTTON } from '../ui/cardButton';
import { clockOf, type CutOffRow, outcomeText, taskLines, useCutOff } from './cutOff';
import { GroupHead, InboxRow, Joined, RowLine, rowTitle, usePlace } from './InboxRow';

const C = RESTART_RESUME.cutOff;

function CutOffLine({ row, at, selected, onDismiss, onPick }: { row: CutOffRow; at: number | null; selected: boolean; onDismiss(): void; onPick(sessionId: string, key: boolean): void }) {
  const sa = useSessionActions();
  const [busy, setBusy] = useState(false);
  const session = useIdx((s) => s.sessions[row.sessionId]);
  const place = usePlace(session?.projectId ?? null);
  if (!session) return null;
  const canContinue = (row.outcome === 'held' || row.outcome === 'pending') && session.restartInterrupt !== undefined;
  return (
    <li data-testid="cutoff-row" data-session={row.sessionId} data-outcome={row.outcome}>
      <InboxRow testId="cutoff-line" sessionId={row.sessionId} {...(row.outcome === 'carried' ? {} : { rail: 'needs' as const, mark: <RowMark kind="needs" label={WORDS.inbox.cutOffBy} /> })} title={rowTitle(session)} hover={[rowTitle(session), at !== null ? clockOf(at) : null].filter(Boolean).join(' · ')}
        selected={selected} onPick={(key) => onPick(row.sessionId, key)} more own={[{ kind: 'item', id: 'cutoff-dismiss', label: C.dismiss, icon: X, onSelect: onDismiss }]}
        answers={canContinue ? <Button size="sm" variant="secondary" className={CARD_BUTTON} data-testid="cutoff-continue" disabled={busy} onClick={() => { setBusy(true); void sa.continueAfterRestart(row.sessionId).finally(() => setBusy(false)); }}>{C.continue}</Button> : null}>
        <RowLine testId="cutoff-outcome"><Joined parts={[place, row.outcome === 'pending' ? WORDS.inbox.cutOffBy : outcomeText(row)]} /></RowLine>
        {taskLines(row.tasks).map((line) => <RowLine key={line} testId="cutoff-tasks">{line}</RowLine>)}
      </InboxRow>
    </li>
  );
}

/**
 * ticket 1765, 2035: after a restart that cut chats off, the first group of the page: one row per main chat that was working or waiting on the person, what
 * happened to it, Continue where it did not carry on; Dismiss in its menu and for all. Nothing is drawn when the list is empty; a later restart replaces it.
 */
export function CutOffCard({ picked, onPick }: { picked: string | null; onPick(sessionId: string, key: boolean): void }) {
  const { at, rows, dismiss } = useCutOff();
  if (rows.length === 0) return null;
  const shown = rows.slice(0, C.maxRows);
  return (
    <section aria-label={WORDS.inbox.cutOffGroup} data-testid="cutoff-card" className="flex min-w-0 flex-col">
      <GroupHead id="cutoff" label={WORDS.inbox.cutOffGroup} count={rows.length}>
        <Button size="sm" variant="quiet" className={BARE_BUTTON} data-testid="cutoff-dismiss-all" onClick={() => dismiss()}>{C.dismissAll}</Button>
      </GroupHead>
      <ul className="flex flex-col">{shown.map((r) => <CutOffLine key={r.sessionId} row={r} at={at} selected={picked === r.sessionId} onDismiss={() => dismiss(r.sessionId)} onPick={onPick} />)}</ul>
      {rows.length > shown.length ? <p className="px-2 pl-7 type-meta text-subtle-foreground">{C.more(rows.length - shown.length)}</p> : null}
    </section>
  );
}
