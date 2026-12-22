import { OBSERVER } from '#config';
import { TriangleAlert } from 'lucide-react';
import { formatAge } from '../lib/format';
import { useTopFinding } from '../store/observerStore';
import { Tooltip } from '../ui';

/** The finding a row shows, or null. ticket 617 / ticket 630: only Stuck and Failing are blockers; Over (the person's own figure) is not shown on a row. */
export function useRowFinding(sessionId: string) {
  const f = useTopFinding(sessionId);
  return f && (f.rule === 'stuck' || f.rule === 'loop') ? f : null;
}

/** ticket 514: the quiet mark on a chat row: the cause word and how long ("Stuck 12m"), plain ink text with a triangle-alert, no fill (ticket 1172: a stuck job needs no action from you, so it is not amber). The sentence is the tooltip. */
export function ObserverMark({ sessionId, now }: { sessionId: string; now: number }) {
  const f = useRowFinding(sessionId);
  if (!f) return null;
  const age = formatAge(Math.max(0, Math.max(now, f.since) - f.from));
  const word = OBSERVER.rules[f.rule].word;
  return (
    <Tooltip bare label={f.text}>
    <span data-observer-mark={f.rule} aria-description={f.text} role="img" aria-label={OBSERVER.copy.markAria(word, age)} className="inline-flex min-w-0 shrink-0 items-center whitespace-nowrap text-xs font-medium text-muted-foreground">
      <TriangleAlert aria-hidden className="mr-0.5 size-icon-status" />{word} <span className="ml-0.5 tabular-nums">{age}</span>
    </span>
    </Tooltip>
  );
}
