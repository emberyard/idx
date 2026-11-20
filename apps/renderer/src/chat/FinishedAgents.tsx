import { LONG_CHAT } from '#config';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { SubagentCard } from '../details/AgentChip';
import { cn } from '../lib/cn';
import type { FinishedAgentsItem } from './longChat';
import { Button } from '../ui';

/** ticket 802: idle or finished sub-agents, one quiet row. Open shows the same chips, in the same order. */
export function FinishedAgentsRow({ group, sessionId }: { group: FinishedAgentsItem; sessionId: string }) {
  const [open, setOpen] = useState(false);
  const n = group.items.length;
  return (
    <div data-finished-agents={n} className="min-w-0">
      <Button variant="quiet" size="sm" aria-expanded={open} aria-label={open ? LONG_CHAT.hideFinished : LONG_CHAT.showFinished} onClick={() => setOpen((v) => !v)} className="flex w-full min-w-0 items-center justify-start gap-2 text-left font-normal text-muted-foreground">
        <ChevronRight aria-hidden className={cn('size-icon-sm shrink-0 motion-safe:transition-transform motion-safe:duration-(--idx-motion-quick) motion-reduce:transition-none', open && 'rotate-90')} />
        <span>{LONG_CHAT.finishedAgents(n)}</span>
      </Button>
      {open ? (
        <div className="mt-1 flex flex-col gap-1 pl-4 motion-safe:transition-opacity motion-safe:duration-(--idx-motion-quick) motion-reduce:transition-none">
          {group.items.map((item) => <SubagentCard key={item.id} item={item} sessionId={sessionId} />)}
        </div>
      ) : null}
    </div>
  );
}
