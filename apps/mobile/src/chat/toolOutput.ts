import { useEffect, useState } from 'react';
import type { Connection, OutputCut } from '@idx/phone-core';

/** IDX-1899: the connection the open chat uses to ask for the rest of a tool output. Set by the chat screen, so a card needs no extra prop. */
let caller: Connection | null = null;

export function useToolOutputCaller(conn: Connection): void {
  useEffect(() => {
    caller = conn;
    return () => { if (caller === conn) caller = null; };
  }, [conn]);
}

export interface FullOutput { text: string | null; state: 'idle' | 'loading' | 'failed'; load: () => void }

/** The whole output of one step, read from the Mac on the first tap and kept while the card is on screen. */
export function useFullOutput(cut: OutputCut | undefined): FullOutput {
  const [text, setText] = useState<string | null>(null);
  const [state, setState] = useState<FullOutput['state']>('idle');
  const load = (): void => {
    if (!cut || state === 'loading' || text !== null) return;
    if (!caller) { setState('failed'); return; }
    setState('loading');
    void caller.call('session.toolOutput', cut.ask).then((r) => { setText(r.output); setState('idle'); }, () => setState('failed'));
  };
  return { text, state, load };
}
