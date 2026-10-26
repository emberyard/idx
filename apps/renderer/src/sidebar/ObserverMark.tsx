import { OBSERVER } from '#config';
import { formatAge } from '../lib/format';
import { useTopFinding } from '../store/observerStore';

/** ticket 514: the quiet mark on a chat row: the cause word and how long ("Stuck 12m"), plain text in the warning colour, no fill. The sentence is the tooltip. */
export function ObserverMark({ sessionId, now }: { sessionId: string; now: number }) {
  const f = useTopFinding(sessionId);
  if (!f) return null;
  const age = formatAge(Math.max(0, Math.max(now, f.since) - f.from));
  const word = OBSERVER.rules[f.rule].word;
  return (
    <span data-observer-mark={f.rule} title={f.text} role="img" aria-label={OBSERVER.copy.markAria(word, age)} className="inline-flex min-w-0 shrink-0 items-center whitespace-nowrap text-2xs font-medium text-warning-foreground">
      {word} <span className="ml-0.5 tabular-nums">{age}</span>
    </span>
  );
}
