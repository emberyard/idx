import { cn } from '../lib/cn';
import { Meter, Tooltip } from '../ui';

/**
 * ticket 1164 (wave 3, lane K3): a plan window's bar. The kit `Meter` (4 high, ink below the warn line, `attn` from it, `danger` once reached, the words "not reported"
 * when the figure is missing) plus the "even pace" tick: where usage would stand if it were spread evenly over the window. One bar for the usage line, the strip, the
 * Activity limit cards and the account panels.
 */
const clampPct = (n: number): number => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0);
export function PaceMeter({ percent, evenPace, label, valueText, paceLabel, testId, paceTestId, className, reached = false }: {
  percent: number | undefined; evenPace?: number | undefined; label: string; valueText: string; paceLabel?: string | undefined;
  testId?: string | undefined; paceTestId?: string | undefined; className?: string | undefined;
  /** True only when the window verdict is rejected. A clamped percent (allowed 99.6 shown as 100) is not reached. */
  reached?: boolean | undefined;
}) {
  return (
    <span className={cn('relative block h-1 min-w-8 flex-1', className)}>
      <Meter value={percent === undefined ? null : clampPct(percent)} label={label} valueText={valueText} tone={reached ? 'reached' : 'auto'} {...(testId ? { testId } : {})} />
      {evenPace !== undefined ? <Tooltip bare label={paceLabel ?? ''}><span aria-hidden data-testid={paceTestId} data-pace={evenPace} className="absolute inset-y-0 w-px bg-foreground/70" style={{ left: `${clampPct(evenPace)}%` }} /></Tooltip> : null}
    </span>
  );
}
