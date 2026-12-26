import { QUICK_ENTRY } from '@idx/protocol/config-quick-entry';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import type { KeyboardEvent } from 'react';
import type { Session } from '../host/rpc';
import { waitReason } from '../sidebar/nextUp';
import { AgentSlot, RowMark } from '../sidebar/marks';
import { SIDEBAR_COLUMN } from '#config';
import { useNeedsYouList } from '../store/attention';
import { sessionLabel } from '../store/selectors';
import { Row } from '../ui';
import { useReviewRows } from '../work/useReviewRows';
import { useWorkingRows } from '../work/useWorkingRows';

const G = WORK_COLUMN.copy;

/** ticket 1908: under an empty box, one line per group of the work column (its words, its rules): the chat that comes first, and how many (ticket 1950: not for Needs you). */
export function WorkLines({ onOpen, onLeave }: { onOpen: (chat: { projectId: string; sessionId: string }) => void; onLeave: () => void }) {
  const needs = useNeedsYouList();
  const review = useReviewRows();
  const working = useWorkingRows();
  const first = needs[0];
  const reason = first ? waitReason(first.waiting.cause, first.waiting.requests) : null;
  const lines: { id: string; label: string; count: number | null; session: Session; mark: React.ReactNode }[] = [
    ...(first && reason ? [{ id: 'needs', label: G.needs, count: null, session: first.session, mark: <RowMark kind={first.reason === 'error' ? 'failed' : 'needs'} label={SIDEBAR_COLUMN.nextUp.reason[reason]} reason={reason} /> }] : []),
    ...(review[0] ? [{ id: 'review', label: G.review, count: review.length, session: review[0].session, mark: <AgentSlot session={review[0].session} /> }] : []),
    ...(working[0] ? [{ id: 'working', label: G.working, count: working.length, session: working[0].session, mark: <RowMark kind="running" label={G.working} /> }] : []),
  ];
  if (lines.length === 0) return null;
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Typing goes to the box: the keys land where the caret is by then.
    if (e.key.length === 1 && e.key !== ' ') { onLeave(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-quick-line]')];
    const to = all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1);
    if (to < 0) onLeave(); else all[Math.min(to, all.length - 1)]?.focus();
  };
  return (
    <ul aria-label={QUICK_ENTRY.copy.work} data-testid="quick-work" onKeyDown={onKeyDown} className="flex flex-col border-t border-separator py-1.5 pr-1.5 pl-3.25">
      {lines.map((l) => {
        const name = sessionLabel(l.session);
        return (
          <li key={l.id}>
            <Row variant="list" size="md" title={name} titleFull={name} leading={l.mark} onClick={() => onOpen({ projectId: l.session.projectId, sessionId: l.session.id })}
              meta={<span className="type-ui text-muted-foreground">{l.label}{l.count === null ? null : <> <span className="tabular-nums">{l.count}</span></>}</span>}
              controlProps={{ 'data-quick-line': l.id, 'aria-label': QUICK_ENTRY.copy.row(l.label, l.count, name) }} />
          </li>
        );
      })}
    </ul>
  );
}
