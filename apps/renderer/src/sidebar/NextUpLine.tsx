import { ChevronDown } from 'lucide-react';
import { useEffect } from 'react';
import { SIDEBAR_COLUMN, shortcutInfo } from '#config';
import { hintSwitch } from '../keys/hints';
import { cn } from '../lib/cn';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { isQuickChat, projectLabel, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { IconButton, Row, Tooltip, Truncate } from '../ui';
import { useSidebarFold } from './layout';
import { ReasonWord, RowMark, type RowMarkKind, WaitCounter } from './marks';
import { RowEnd } from './RowEnd';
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
  // ticket 1747: the fold is a host-owned sidebar fold (`nextUp`), so it survives a relaunch and a chat can open it.
  const { open, set: setOpen } = useSidebarFold('nextUp');
  useEffect(() => { if (list.length <= 1 && open) setOpen(false); }, [list.length, open, setOpen]);
  const head = list[0];
  if (!head) return null;
  const place = (e: NeedsYouEntry): string => { const p = projects[e.projectId]; return p ? (isQuickChat(p) ? COPY.noProject : projectLabel(p)) : ''; };
  const go = (e: NeedsYouEntry): void => { if (openId !== e.sessionId) hintSwitch('chat'); void actions.openChat(e.projectId, e.sessionId); };
  const keys = shortcutInfo('attention.next').keys[0] ?? '';
  const ask = askLine(head.waiting);
  const word = waitReason(head.waiting.cause, head.waiting.requests);
  const title = sessionLabel(head.session);
  // ticket 1757: ONE line (the shape, "Next up", the title); the project, the reason word and what it asks are in the hover text. "1 of N" is in the right grid (both columns), and the
  // chevron that unfolds the whole list takes its place while the line is hovered or focused, so the counter never sits on the title and the line has one height.
  const full = [COPY.open(title), place(head), COPY.reason[word], ask].filter(Boolean).join(' \u00b7 ');
  return (
    <section aria-label={COPY.label} data-sidebar-section="needs-you" data-testid="next-up" data-count={list.length} className="shrink-0 pr-2 pl-3 pt-1">
      <div data-next-up className="relative h-control min-w-0 rounded-md bg-overlay-selected/60">
        <Row variant="list" size="md" className="min-w-0" testId="next-up-open" rootProps={{ 'data-session': head.sessionId }} trailingOverlay trailingOnHover={list.length > 1}
          controlProps={{ 'aria-label': COPY.open(title), className: '[&_[data-row-leading]]:w-auto [&_[data-row-meta]]:pl-0 [&_[data-row-meta]]:shrink-0 [&_[data-row-body]>.flex-1]:min-w-8 [&_[data-row-title]]:text-sidebar-foreground' }}
          onClick={() => go(head)} title={title} titleFull={`${full} \u00b7 ${keys}`}
          leading={<span className="inline-flex items-center gap-2"><RowMark kind={markOf(head)} label={COPY.reason[word]} reason={word} /><span data-next-up-label className="type-caption text-sidebar-muted-foreground">{COPY.label}</span></span>}
          meta={<RowEnd span={<span data-reveal-rest={list.length > 1 ? '' : undefined} className="inline-flex"><WaitCounter text={COPY.counter(1, list.length)} /></span>} />}
          trailing={list.length > 1 ? (
            <span className="flex w-[calc(var(--spacing-sidebar-r2)+var(--spacing-sidebar-r-gap)+var(--spacing-sidebar-r1))] justify-end [&_button]:-mr-1">
              <Tooltip label={open ? COPY.hideAll : COPY.showAll}>
                <IconButton label={open ? COPY.hideAll : COPY.showAll} size="xs" variant="quiet" data-testid="next-up-toggle" aria-expanded={open} aria-controls="next-up-list" onClick={() => setOpen(!open)}>
                  <ChevronDown aria-hidden className={cn('transition-quick', open && 'rotate-180')} />
                </IconButton>
              </Tooltip>
            </span>
          ) : undefined} />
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
