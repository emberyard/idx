import { RECAP } from '#config';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { formatAge } from '../lib/format';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { useActions, useClient, useIdxStore } from '../store/context';
import { Button } from '../ui';
import { startFreshWithNotes, useOpenedIdle } from './RecapCard';
import { SlotItem } from './slot/Slot';

/** ticket 1949: the quietest line above the message box: "Idle 16h · Start fresh with notes". Nothing is sent until the person presses Enter. */
export function IdleLine({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const width = useReadingWidth();
  const { idleMs, show } = useOpenedIdle(sessionId);
  if (!show) return null;
  const idle = RECAP.copy.idleFor(formatAge(idleMs));
  return (
    <SlotItem rank="quiet" order={1} line={idle}>
      <div data-testid="idle-line" className={cn('mx-auto flex w-full min-w-0 items-center gap-2 px-gutter pb-1', width)}>
        <span className="pl-3 type-meta text-muted-foreground">{idle}</span>
        <Button size="sm" variant="quiet" onClick={() => void startFreshWithNotes(client, actions, store, sessionId)}>{CALM_SCREEN.copy.startFresh}</Button>
      </div>
    </SlotItem>
  );
}
