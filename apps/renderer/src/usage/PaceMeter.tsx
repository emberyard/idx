import { LimitMeter } from '../ui';
import type { StripWindow } from './stripModel';
import { windowBar } from '../activity/limitsModel';

/**
 * A plan window's bar on the usage line and strip: the one limit bar (`LimitMeter`, fill = what is LEFT, ink / amber / red from the
 * one rule). The even-pace mark is kept only where there is room for it and its hover words (Activity), so these small bars carry none.
 */
export function WindowMeter({ w, label, testId, className, variant = 'bar' }: { w: StripWindow; label: string; testId?: string | undefined; className?: string | undefined; variant?: 'bar' | 'ring' }) {
  return <LimitMeter bar={windowBar(w)} label={label} variant={variant} testId={testId} className={className} />;
}
