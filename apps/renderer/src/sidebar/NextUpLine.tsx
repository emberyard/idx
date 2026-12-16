import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SIDEBAR_COLUMN, shortcutInfo } from '#config';
import { hintSwitch } from '../keys/hints';
import { cn } from '../lib/cn';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { isQuickChat, projectLabel, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { IconButton, Row, Tooltip, Truncate } from '../ui';
import { ReasonWord, RowMark, type RowMarkKind, rowRail, WaitCounter } from './marks';
import { askLine, waitReason } from './nextUp';

/**
 * ticket 1748 "Next up": the one fixed line at the top of the sidebar that replaces the Needs you list at rest. It names the chat that has waited longest (the first of the
 * one Needs you list, the order the next-waiting key walks), its project and what it asks, with "1 of N". A click opens it; the chevron unfolds the whole list in place.
 * It is the same height with 2 or 70 waiting. The other waiting chats are found by their own marks in their project rows. Nothing here opens a chat by itself.
 * Nothing renders when nothing waits.
 */
const COPY = SIDEBAR_COLUMN.nextUp;
const markOf = (e: NeedsYouEntry): RowMarkKind => (e.reason === 'error' ? 'failed' : 'needs');

export function NextUpLine() {
  const actions = useActions();
  const list = useNeedsYouList();
  const projects = useIdx((s) => s.projects);
  const openId = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const [open, setOpen] = useState(false);
  useEffect(() => { if (list.length <= 1) setOpen(false); }, [list.length]);
  const head = list[0];
  if (!head) return null;
  const place = (e: NeedsYouEntry): string => { const p = projects[e.projectId]; return p ? (isQuickChat(p) ? COPY.noProject : projectLabel(p)) : ''; };
  const go = (e: NeedsYouEntry): void => { if (openId !== e.sessionId) hintSwitch('chat'); void actions.openChat(e.projectId, e.sessionId); };
  const keys = shortcutInfo('attention.next').keys[0] ?? '';
  const ask = askLine(head.waiting);
  const word = waitReason(head.waiting.cause, head.waiting.requests);
  const title = sessionLabel(head.session);
  return (
    <section aria-label={COPY.label} data-sidebar-section="needs-you" data-testid="next-up" data-count={list.length} className="shrink-0 pr-2 pl-3 pt-1">
      <div data-next-up className={cn('relative flex min-h-11 min-w-0 items-center gap-1 rounded-md bg-overlay-selected/60 pr-1', rowRail(markOf(head)))}>
        <Row variant="list" size="lg" className="min-w-0 flex-1" testId="next-up-open" rootProps={{ 'data-session': head.sessionId }} controlProps={{ 'aria-label': COPY.open(title) }}
          onClick={() => go(head)} title={title} titleFull={`${COPY.open(title)} · ${keys}`}
          leading={<RowMark kind={markOf(head)} label={COPY.reason[word]} />}
          note={(
            <span className="flex min-w-0 items-center gap-1 type-caption text-sidebar-muted-foreground">
              <span data-next-up-place className="max-w-24 shrink-0 truncate">{place(head)}</span>
              <span aria-hidden>{'·'}</span>
              <ReasonWord reason={word} rest={false} className="font-medium" />
              {ask ? <span data-next-up-ask className="min-w-0 flex-1 truncate">{ask}</span> : null}
            </span>
          )}
          meta={<WaitCounter text={COPY.counter(1, list.length)} />} />
        {list.length > 1 ? (
          <Tooltip label={open ? COPY.hideAll : COPY.showAll}>
            <IconButton label={open ? COPY.hideAll : COPY.showAll} size="sm" variant="quiet" data-testid="next-up-toggle" aria-expanded={open} aria-controls="next-up-list" onClick={() => setOpen((v) => !v)}>
              <ChevronDown aria-hidden className={cn('transition-quick', open && 'rotate-180')} />
            </IconButton>
          </Tooltip>
        ) : <span aria-hidden className="size-6 shrink-0" />}
      </div>
      {open ? (
        <ul id="next-up-list" data-testid="next-up-list" aria-label={COPY.listLabel} className="scroll-overlay mt-1 flex max-h-64 flex-col">
          {list.map((e) => {
            const w = waitReason(e.waiting.cause, e.waiting.requests);
            const k = markOf(e);
            return (
              <li key={e.sessionId} data-next-up-row={e.sessionId}>
                <Row variant="list" size="md" className={cn('w-full', rowRail(k))} onClick={() => go(e)} title={sessionLabel(e.session)} controlProps={{ 'aria-label': `${sessionLabel(e.session)}, ${place(e)}, ${COPY.reason[w]}` }}
                  leading={<RowMark kind={k} label={COPY.reason[w]} />}
                  meta={<span className="inline-flex items-center gap-2"><span className="max-w-24 truncate text-sidebar-subtle-foreground">{place(e)}</span><ReasonWord reason={w} rest={false} /></span>} />
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
