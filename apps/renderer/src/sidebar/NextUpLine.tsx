import { ChevronDown } from 'lucide-react';
import { type MouseEvent, useEffect, useRef, useState } from 'react';
import { RENDERER, SIDEBAR_COLUMN, shortcutInfo } from '#config';
import { HOME_PAGE } from '@idx/protocol/config-home';
import { hintSwitch } from '../keys/hints';
import { cn } from '../lib/cn';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { isQuickChat, projectLabel, selectActiveSessionId, sessionLabel } from '../store/selectors';
import { Button, Popover, Row } from '../ui';
import { useAnswered } from '../inbox/answered';
import { needsKind, type NeedsKind } from '../inbox/inboxModel';
import { NeedsRow } from '../inbox/NeedsRow';
import { usePendingRequests } from '../inbox/usePendingRequests';
import { useNow } from '../lib/useNow';
import { useSidebarFold } from './layout';
import { ReasonWord, RowMark, type RowMarkKind } from './marks';
import { RowEnd } from './RowEnd';
import { waitReason } from './nextUp';

/**
 * ticket 1748 "Next up": the one fixed line at the top of the sidebar that replaces the Needs you list at rest. It names the chat that has waited longest (the first of the
 * one Needs you list, the order the next-waiting key walks), its project and what it asks, with "1 of N". A click anywhere on the line (or Enter/Space) opens and closes the list; each row opens its chat (ticket 1768: the collapsed line says how many wait).
 * It is the same height with 2 or 70 waiting.
 *
 * ticket 1889: with exactly one chat waiting the line IS that chat (name and reason; a click opens it). A request that can be answered inline
 * (approval, one-choice question) can also be answered in a popover, without leaving the chat in front: "Answer" on the single line, a click on a
 * row of the list. The popover never puts focus on an answer button (ticket 384). The other waiting chats are found by their own marks in their project rows. Nothing here opens a chat by itself.
 * Nothing renders when nothing waits.
 */
const COPY = SIDEBAR_COLUMN.nextUp;
export const markOf = (e: NeedsYouEntry): RowMarkKind => (e.reason === 'error' ? 'failed' : 'needs');
/** ticket 1889: the kinds whose card answers by itself; the rest (plan, form, several questions, a failure) are read in their chat. */
export const INLINE: ReadonlySet<NeedsKind> = new Set<NeedsKind>(['tool', 'edit', 'question']);

/** ticket 1889: the existing Needs you card, inside the popover. It listens to no keys and takes no focus. */
export function AnswerCard({ entry, kind, onOpen }: { entry: NeedsYouEntry; kind: NeedsKind; onOpen(): void }) {
  const now = useNow(RENDERER.ageTickMs);
  return (
    <>
      <ul className="flex flex-col">
        <NeedsRow entry={entry} kind={kind} now={now} active={false} listen={false} primary={false} noMenu onCopied={() => undefined} />
      </ul>
      {/* The other cards draw their own Open chat. */}
      {kind !== 'tool' && kind !== 'edit' ? null : <div className="flex justify-end p-1"><Button size="sm" variant="quiet" data-testid="next-up-answer-chat" onClick={onOpen}>{HOME_PAGE.copy.openChat}</Button></div>}
    </>
  );
}

export function NextUpLine() {
  const actions = useActions();
  const list = useNeedsYouList();
  const projects = useIdx((s) => s.projects);
  const body = useRef<HTMLDivElement>(null);
  const openId = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null));
  const view = useIdx((s) => s.view);
  // ticket 1747: the fold is a host-owned sidebar fold (`nextUp`), so it survives a relaunch and a chat can open it.
  const { open, set: setOpen } = useSidebarFold('nextUp');
  const head = list[0];
  const fetched = usePendingRequests(open || list.length < 2 ? list : []);
  const [answering, setAnswering] = useState<string | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const answeringEntry = answering !== null && answering !== openId ? list.find((e) => e.sessionId === answering) : undefined;
  const closeAnswer = (): void => {
    // The answered height is Home's (it holds the row's place); left behind here it would pad this card the next time.
    if (answering !== null && view !== 'home') useAnswered.getState().clear(answering);
    setAnswering(null);
  };
  // Answered (or opened): forget it, so a later request from that chat never opens the popover by itself.
  useEffect(() => { if (answering !== null && !answeringEntry) closeAnswer(); });
  if (!head) return null;
  const place = (e: NeedsYouEntry): string => { const p = projects[e.projectId]; return p ? (isQuickChat(p) ? COPY.noProject : projectLabel(p)) : ''; };
  const go = (e: NeedsYouEntry): void => { if (openId !== e.sessionId) hintSwitch('chat'); void actions.openChat(e.projectId, e.sessionId); };
  const keys = shortcutInfo('attention.next').keys[0] ?? '';
  const word = waitReason(head.waiting.cause, head.waiting.requests);
  /** Answerable without leaving: the chat is not the one in front (its card is there) and the card has its own answer buttons. */
  const inline = (e: NeedsYouEntry): boolean => e.sessionId !== openId && INLINE.has(needsKind(e.waiting, fetched));
  const answer = (e: NeedsYouEntry, ev: MouseEvent<HTMLElement>): void => { anchor.current = ev.currentTarget; setAnswering(e.sessionId); };
  const panel = (
    <Popover open={answeringEntry !== undefined} onOpenChange={(o) => { if (!o) closeAnswer(); }} anchorRef={anchor} label={answeringEntry ? COPY.answerPanel(sessionLabel(answeringEntry.session)) : COPY.label} initialFocusRef={body} className="w-96">
      <div ref={body} tabIndex={-1} data-testid="next-up-answer" className="p-1 outline-none">
        {answeringEntry ? <AnswerCard entry={answeringEntry} kind={needsKind(answeringEntry.waiting, fetched)} onOpen={() => { closeAnswer(); go(answeringEntry); }} /> : null}
      </div>
    </Popover>
  );
  if (list.length === 1) {
    const name = sessionLabel(head.session);
    return (
      <section aria-label={COPY.label} data-sidebar-section="needs-you" data-testid="next-up" data-count={1} className="shrink-0 pr-2 pl-3 pt-1">
        <div data-next-up className="relative flex h-control min-w-0 items-center gap-1 rounded-md bg-overlay-selected/60">
          <Row variant="list" size="md" className="min-w-0 flex-1" testId="next-up-one" rootProps={{ 'data-session': head.sessionId }}
            controlProps={{ 'aria-label': `${name}, ${place(head)}, ${COPY.reason[word]}`, className: '[&_[data-row-leading]]:w-auto [&_[data-row-meta]]:pl-0 [&_[data-row-meta]]:shrink-0 [&_[data-row-title]]:text-sidebar-foreground' }}
            onClick={() => go(head)} title={name} titleFull={`${name} \u00b7 ${place(head)} \u00b7 ${COPY.reason[word]} \u00b7 ${keys}`}
            leading={<RowMark kind={markOf(head)} label={COPY.reason[word]} reason={word} />}
            meta={<ReasonWord reason={word} rest={false} />} />
          {inline(head) ? <Button size="sm" variant="quiet" className="mr-1 shrink-0" data-testid="next-up-answer-open" aria-haspopup="dialog" aria-label={COPY.answerHereLabel(name)} onClick={(ev) => answer(head, ev)}>{COPY.answerHere}</Button> : null}
        </div>
        {panel}
      </section>
    );
  }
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
                <Row variant="list" size="md" className="w-full" onClick={(ev) => (inline(e) || (e.sessionId !== openId && needsKind(e.waiting, fetched) === 'loading') ? answer(e, ev) : go(e))} title={sessionLabel(e.session)} controlProps={{ 'aria-label': `${sessionLabel(e.session)}, ${place(e)}, ${COPY.reason[w]}` }}
                  leading={<RowMark kind={k} label={COPY.reason[w]} />}
                  meta={<span className="inline-flex items-center gap-2"><span className="max-w-24 truncate text-sidebar-subtle-foreground">{place(e)}</span><ReasonWord reason={w} rest={false} /></span>} />
              </li>
            );
          })}
        </ul>
      ) : null}
      {panel}
    </section>
  );
}
