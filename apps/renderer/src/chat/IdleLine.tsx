import { RECAP } from '#config';
import { useEffect, useState } from 'react';
import { useEngine } from '../app/engine';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { formatAge } from '../lib/format';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { useActions, useClient, useIdxStore } from '../store/context';
import { Button } from '../ui';
import { costHint } from './recap';
import { startFreshWithNotes, useOpenedIdle } from './RecapCard';
import { SlotItem } from './slot/Slot';

/** ticket 1949: the quietest line above the message box: "Idle 16h · Start fresh with notes". Nothing is sent until the person presses Enter. */
export function IdleLine({ sessionId, away = false }: { sessionId: string; /** The reader is scrolled up in the thread. */ away?: boolean }) {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const width = useReadingWidth();
  const { idleMs, show } = useOpenedIdle(sessionId);
  // ticket 2023: offered only when it saves real money (the cache is cold and the chat the CLI reports is big; an unreported size is not
  // guessed), and never while the background service is silent or the reader is scrolled up. The ... menu always has it.
  const offline = useEngine((s) => s.down !== null);
  const [saves, setSaves] = useState<string | null>(null);
  useEffect(() => {
    if (!show || offline) return; // asked again once the service is back
    let live = true;
    client.call('session.recap', { id: sessionId }).then((f) => { if (live && f?.sessionId === sessionId && costHint(f, idleMs, '').freshPrimary) setSaves(sessionId); }, () => undefined);
    return () => { live = false; };
  }, [show, offline, idleMs, client, sessionId]);
  if (!show || offline || away || saves !== sessionId) return null;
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
