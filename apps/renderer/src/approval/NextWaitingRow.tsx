import { shortcutInfo } from '#config';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { useEffect, useRef, useState } from 'react';
import { SlotItem } from '../chat/slot/Slot';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { EMPTY_PERMISSIONS } from '../store/store';
import { useActions, useIdx } from '../store/context';
import { wasAnsweredHere } from '../store/answeredHere';
import { useNeedsYouList } from '../store/attention';
import { sessionLabel } from '../store/selectors';
import { Button, Kbd, Truncate } from '../ui';

/**
 * ticket 1163, 1949: in the slot above the message box, where the request was, once the chat's last request is answered and another chat still waits: one row, "Next: <chat>
 * needs you", how many more, and Open (⌘⇧U), or (ticket 1889) "Back to <chat>" when nothing else waits. It never opens by itself (same rule as the phone's NextWaiting). Shown only after an
 * answer was given here, never just because other chats wait.
 */
export function NextWaitingRow({ sessionId }: { sessionId: string }) {
  const actions = useActions();
  const requests = useIdx((s) => s.permissions[sessionId] ?? EMPTY_PERMISSIONS);
  const pending = requests.length;
  const sent = useIdx((s) => s.outgoing[sessionId]?.length ?? 0);
  const list = useNeedsYouList();
  const width = useReadingWidth();
  // ticket 1971: the chats that waited when the answer was given here; null = no offer. Later arrivals stay in the Inbox.
  const [offer, setOffer] = useState<ReadonlySet<string> | null>(null);
  // ticket 1889: the chat left to answer this one, offered once nothing else waits.
  const cameFrom = useIdx((s) => (s.cameFrom && s.cameFrom.sessionId !== sessionId ? s.cameFrom : null));
  const back = useIdx((s) => (cameFrom ? s.sessions[cameFrom.sessionId] : undefined));
  const before = useRef(requests);
  useEffect(() => {
    const was = before.current;
    before.current = requests;
    if (requests.length > 0) setOffer(null);
    else if (was.some((p) => wasAnsweredHere(p.id))) setOffer(new Set(list.map((w) => w.sessionId)));
    // Only the change of this chat's requests makes an offer; the list is read as it stands then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requests]);
  // The next send takes the offer away.
  const sentBefore = useRef(sent);
  useEffect(() => {
    if (sent > sentBefore.current) setOffer(null);
    sentBefore.current = sent;
  }, [sent]);
  if (offer === null || pending > 0) return null;
  const others = list.filter((w) => w.sessionId !== sessionId && offer.has(w.sessionId));
  if (others.length === 0) {
    if (!cameFrom || !back || back.archived) return null;
    const words = APPROVAL_FLOW.copy.backTo(sessionLabel(back));
    return (
      <SlotItem rank="next" line={CALM_SCREEN.slot.next}>
        <div data-testid="next-waiting" role="status" className={cn('mx-auto flex w-full min-w-0 items-center justify-end gap-2 px-gutter pb-2', width)}>
          <Button size="sm" variant="secondary" data-testid="next-waiting-back" className="min-w-0" onClick={() => void actions.openChat(cameFrom.projectId, cameFrom.sessionId)}><Truncate text={words} className="min-w-0" /></Button>
        </div>
      </SlotItem>
    );
  }
  // The same order as ⌘⇧U: the next one after this chat in the oldest-first list, else the first.
  const at = list.findIndex((w) => w.sessionId === sessionId);
  const next = (at >= 0 ? list.slice(at + 1).find((w) => w.sessionId !== sessionId && offer.has(w.sessionId)) : undefined) ?? others[0]!;
  const more = others.length - 1;
  const keys = shortcutInfo('attention.next').keys[0] ?? '';
  const line = APPROVAL_FLOW.copy.nextLine(sessionLabel(next.session));
  return (
    <SlotItem rank="next" line={CALM_SCREEN.slot.next}>
      <div data-testid="next-waiting" role="status" className={cn('mx-auto flex w-full min-w-0 items-center gap-2 px-gutter pb-2', width)}>
        <Truncate text={line} className="min-w-0 flex-1 pl-3 type-meta text-foreground" />
        {more > 0 ? <span data-testid="next-waiting-more" className="shrink-0 type-meta text-muted-foreground">{APPROVAL_FLOW.copy.more(more)}</span> : null}
        <Button size="sm" variant="secondary" data-testid="next-waiting-open" onClick={() => actions.jumpToNextAttention()}>{APPROVAL_FLOW.copy.open} <Kbd keys={keys} /></Button>
      </div>
    </SlotItem>
  );
}
