import { ChevronDown } from 'lucide-react';
import { SIDEBAR_COLUMN, shortcutInfo } from '#config';
import { hintSwitch } from '../keys/hints';
import { cn } from '../lib/cn';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { isQuickChat, projectLabel, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { Row } from '../ui';
import { useSidebarFold } from './layout';
import { ReasonWord, RowMark, type RowMarkKind } from './marks';
import { RowEnd } from './RowEnd';
import { waitReason } from './nextUp';

/**
 * ticket 1748 "Next up": the one fixed line at the top of the sidebar that replaces the Needs you list at rest. It names the chat that has waited longest (the first of the
 * one Needs you list, the order the next-waiting key walks), its project and what it asks, with "1 of N". A click anywhere on the line (or Enter/Space) opens and closes the list; each row opens its chat (ticket 1768: the collapsed line says how many wait).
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
  // ticket 1747: the fold is a host-owned sidebar fold (`nextUp`), so it survives a relaunch and a chat can open it.
  const { open, set: setOpen } = useSidebarFold('nextUp');
  const head = list[0];
  if (!head) return null;
  const place = (e: NeedsYouEntry): string => { const p = projects[e.projectId]; return p ? (isQuickChat(p) ? COPY.noProject : projectLabel(p)) : ''; };
  const go = (e: NeedsYouEntry): void => { if (openId !== e.sessionId) hintSwitch('chat'); void actions.openChat(e.projectId, e.sessionId); };
  const keys = shortcutInfo('attention.next').keys[0] ?? '';
  const word = waitReason(head.waiting.cause, head.waiting.requests);
  const text = COPY.count(list.length);
  // ticket 1768: the whole line is ONE button (aria-expanded); the chevron is only its icon. It names the count; each row in the open list opens its chat.
  const full = `${text} \u00b7 ${open ? COPY.hideAll : COPY.showAll} \u00b7 ${keys}`;
  return (
    <section aria-label={COPY.label} data-sidebar-section="needs-you" data-testid="next-up" data-count={list.length} className="shrink-0 pr-2 pl-3 pt-1">
      <div data-next-up className="relative h-control min-w-0 rounded-md bg-overlay-selected/60">
        <Row variant="list" size="md" className="min-w-0" testId="next-up-toggle" rootProps={{ 'data-session': head.sessionId }}
          controlProps={{ 'aria-label': text, 'aria-expanded': open, 'aria-controls': 'next-up-list', className: '[&_[data-row-leading]]:w-auto [&_[data-row-meta]]:pl-0 [&_[data-row-meta]]:shrink-0 [&_[data-row-title]]:text-sidebar-foreground' }}
          onClick={() => setOpen(!open)} title={text} titleFull={full}
          leading={<RowMark kind={markOf(head)} label={COPY.reason[word]} reason={word} />}
          meta={<ChevronDown aria-hidden data-next-up-chevron className={cn('size-icon-status shrink-0 text-sidebar-muted-foreground transition-quick', open && 'rotate-180')} />} />
      </div>
      {open ? (
        <ul id="next-up-list" data-testid="next-up-list" aria-label={COPY.listLabel} className="scroll-overlay mt-1 flex max-h-64 flex-col">
          {list.map((e) => {
            const w = waitReason(e.waiting.cause, e.waiting.requests);
            const k = markOf(e);
            return (
              <li key={e.sessionId} data-next-up-row={e.sessionId}>
                <Row variant="list" size="md" className="w-full" onClick={() => go(e)} title={sessionLabel(e.session)} controlProps={{ 'aria-label': `${sessionLabel(e.session)}, ${place(e)}, ${COPY.reason[w]}` }}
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
