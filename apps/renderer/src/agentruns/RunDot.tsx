import { Loader } from '../ui';
import { cn } from '../lib/cn';
import type { RunState } from './runs';

/**
 * A run's state, in the one place colour is allowed to speak: amber waits on you, red stopped or failed (a run paused by the person's own rule is quiet grey). Working is the quiet loader (still, in a list);
 * done is a grey dot. The word beside it always says the same, so colour is never the only cue.
 */
export function RunDot({ state, label }: { state: RunState; label: string }) {
  return (
    <span data-run-dot={state} role="img" aria-label={label} title={label} className="inline-grid size-icon-sm shrink-0 place-items-center">
      {state === 'working' ? <Loader still />
        : <span className={cn('size-dot-state rounded-full', state === 'needs' ? 'bg-attn ring-3 ring-attn/15' : state === 'stopped' ? 'bg-danger' : 'bg-status-idle')} />}
    </span>
  );
}

/** The colour of a run's one line: amber when it asks, red when it stopped, quiet otherwise. */
export const lineTone = (state: RunState): string => (state === 'needs' ? 'text-attn-text' : state === 'stopped' ? 'text-danger-text' : 'text-muted-foreground');
