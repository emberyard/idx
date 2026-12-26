import { MASTER_HANDOFF } from '@idx/protocol/config-master';
import { useMemo } from 'react';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { SlotItem } from '../chat/slot/Slot';
import { useSwapGuard } from '../chat/cardFocus';
import { PermissionCard } from '../chat/PermissionCard';
import type { Permission } from '../host/rpc';
import { usePendingRequests } from '../inbox/usePendingRequests';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { leadIdOf, useNestRev } from '../sidebar/nest';
import { useNeedsYouList } from '../store/attention';
import { useMasterOn, useWorkRows } from './useMaster';

/**
 * ticket 1587 (hand-off): when a Worker of this coordinator waits on a question or an approval, the person answers it HERE, on the app's own card,
 * under a line that says which Worker asks and for which piece of work. The answer goes straight to the Worker's chat
 * (`answerPermission` with the Worker's id): the coordinator model never sees, answers or approves it. Which chats wait is the one Needs you list
 * (`useNeedsYouList`); a request this window has not loaded yet is fetched with the same read the Inbox uses. The cards are never `active`, so the
 * keys 1/2/3 stay with the chat in front and a card never takes the keyboard.
 */
export function MasterWorkerAsks({ sessionId, projectId }: { sessionId: string; projectId: string }) {
  const on = useMasterOn();
  useNestRev();
  const reading = useReadingWidth();
  const needs = useNeedsYouList();
  const mine = useMemo(() => needs.filter((e) => leadIdOf(e.sessionId) === sessionId), [needs, sessionId]);
  usePendingRequests(mine);
  const rows = useWorkRows(projectId, on && mine.length > 0, true);
  // A failed or stuck Worker has nothing to answer here: it must not take the slot with an empty block.
  const asks = mine.filter((e) => e.waiting.requests.length > 0);
  if (!on || asks.length === 0) return null;
  const list = Array.isArray(rows) ? rows : [];
  return (
    <SlotItem rank="request" order={1} line={CALM_SCREEN.slot.worker}>
    <div data-master-worker-asks className={cn('mx-auto flex max-h-[55dvh] w-full shrink-0 flex-col gap-3 overflow-y-auto px-gutter pb-2', reading)}>
      {asks.map((e) => {
        const item = list.find((r) => r.owner?.sessionId === e.sessionId || r.chats.some((c) => c.sessionId === e.sessionId))?.title ?? null;
        const label = MASTER_HANDOFF.copy.askedBy(e.session.title, item);
        return (
          <section key={e.sessionId} data-worker-ask={e.sessionId} aria-label={MASTER_HANDOFF.copy.asks(label)} className={cn('flex min-w-0 flex-col gap-1', asks.length === 1 ? 'min-h-0' : 'shrink-0')}>
            <p data-worker-ask-label className="min-w-0 truncate text-sm font-medium text-foreground-strong">{MASTER_HANDOFF.copy.asks(label)}</p>
            <WorkerCard permission={e.waiting.requests[0]!} />
          </section>
        );
      })}
    </div>
    </SlotItem>
  );
}

/** ticket 1880: the Worker's newest request takes the place of the one before; a press just after that answers nothing. */
function WorkerCard({ permission }: { permission: Permission }) {
  const swap = useSwapGuard(permission.id);
  return (
    <div className="flex min-h-0 flex-col" onClickCapture={swap.block} onPointerDownCapture={swap.block}>
      <PermissionCard key={permission.id} permission={permission} active={false} />
    </div>
  );
}
