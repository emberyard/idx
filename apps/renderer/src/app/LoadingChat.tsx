import { HISTORY, WORDS } from '#config';
import { useEffect, useState } from 'react';
import { useHostUi } from '../host/hostSession';
import { cn } from '../lib/cn';
import { loadMessages } from '../store/hydrate';
import { useClient, useIdxStore } from '../store/context';
import { Button, Skeleton, Tooltip } from '../ui';
import { CARD_BUTTON } from '../ui/cardButton';

/** The shape of a chat: two messages from the person (right) and two replies with a block of code. Widths are shares of the column. */
const SHAPE: readonly (readonly [kind: 'me' | 'line' | 'code', share: string])[] = [
  ['me', 'w-[44%]'], ['line', 'w-[92%]'], ['line', 'w-[88%]'], ['line', 'w-[64%]'], ['me', 'w-[36%]'], ['line', 'w-[90%]'], ['line', 'w-[95%]'], ['line', 'w-[58%]'], ['code', 'w-full'], ['line', 'w-[84%]'], ['line', 'w-[40%]'],
];
const BAR = { me: 'h-9 self-end rounded-xl', line: 'h-3 rounded-sm', code: 'h-40 rounded-md' } as const;

/** A chat whose messages are slow to arrive: its shape, how long it has been, and one way to ask again. */
export function LoadingChat({ sessionId, className }: { sessionId: string; className?: string | undefined }) {
  const client = useClient();
  const store = useIdxStore();
  const machine = useHostUi((s) => (s.remote ? s.label : null));
  // The first seconds passed before this appeared (`HISTORY.skeletonDelayMs`).
  const [since] = useState(() => Date.now() - HISTORY.skeletonDelayMs);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const sec = Math.max(1, Math.round((now - since) / 1000));
  return (
    <div data-loading-chat role="status" aria-label="Loading transcript" className={cn('flex w-full flex-col gap-3', className)}>
      {SHAPE.map(([kind, share], i) => <Skeleton key={i} className={cn(BAR[kind], share, 'shrink-0 bg-overlay-selected', kind === 'me' && i > 0 && 'mt-2')} />)}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <p data-loading-line className="type-meta text-subtle-foreground">{machine ? WORDS.mac.readingFrom(machine, sec) : WORDS.mac.reading(sec)}</p>
        <Tooltip label={WORDS.mac.loadAgainHelp}>
          <Button size="sm" variant="secondary" className={CARD_BUTTON} data-load-again onClick={() => void loadMessages(client, store, sessionId)}>{WORDS.mac.loadAgain}</Button>
        </Tooltip>
      </div>
    </div>
  );
}
