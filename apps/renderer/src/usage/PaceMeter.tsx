import { useRef } from 'react';
import { cn } from '../lib/cn';
import { Meter } from '../ui';
import { useAnchoredTooltip } from '../ui/Tooltip';

/**
 * ticket 1164 (wave 3, lane K3): a plan window's bar. The kit `Meter` (4 high, ink below the warn line, `attn` from it, `danger` once reached, the words "not reported"
 * when the figure is missing) plus the "even pace" tick: where usage would stand if it were spread evenly over the window. One bar for the usage line, the strip, the
 * Activity limit cards and the account panels.
 */
const clampPct = (n: number): number => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0);

/** The even-pace tick. One pixel, so the label is a kit tooltip on the tick itself (a wrapper would shift it). */
function PaceTick({ evenPace, paceLabel, paceTestId }: { evenPace: number; paceLabel?: string | undefined; paceTestId?: string | undefined }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useAnchoredTooltip(paceLabel, anchor);
  return (
    <span ref={anchor} aria-hidden data-testid={paceTestId} data-pace={evenPace} className="absolute inset-y-0 w-px bg-foreground/70" style={{ left: `${clampPct(evenPace)}%` }} {...tip.handlers} {...(tip.describedBy ? { 'aria-describedby': tip.describedBy } : {})}>
      {tip.node}
    </span>
  );
}

export function PaceMeter({ percent, evenPace, label, valueText, paceLabel, testId, paceTestId, className }: {
  percent: number | undefined; evenPace?: number | undefined; label: string; valueText: string; paceLabel?: string | undefined;
  testId?: string | undefined; paceTestId?: string | undefined; className?: string | undefined;
}) {
  return (
    <span className={cn('relative block h-1 min-w-8 flex-1', className)}>
      <Meter value={percent === undefined ? null : clampPct(percent)} label={label} valueText={valueText} {...(testId ? { testId } : {})} />
      {evenPace !== undefined ? <PaceTick evenPace={evenPace} paceLabel={paceLabel} paceTestId={paceTestId} /> : null}
    </span>
  );
}
