import { SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { forwardRef, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { Tooltip } from '../ui/Tooltip';
import { guardKeyboard } from './cardFocus';

/**
 * Allow for a serious request: press and hold for `SERIOUS_APPROVAL.holdMs`; a dark fill runs across the red button, and letting
 * go early (or leaving the button) sends nothing. A keyboard press (Enter or Space, a click with `detail === 0`) allows at once
 * once the card is armed: the person already pressed Review and moved focus here on purpose, and holding a key is not possible
 * for everyone (same reasoning as VoiceOver's plain tap in the iPhone app).
 */
export const HoldAllow = forwardRef<HTMLButtonElement, { onDone: () => void; armed: () => boolean; disabled?: boolean; className?: string }>(function HoldAllow({ onDone, armed, disabled, className }, ref) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const stop = () => { window.clearTimeout(timer.current); timer.current = undefined; setHolding(false); };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const start = (e: { button: number }) => {
    if (disabled || e.button !== 0 || timer.current !== undefined) return;
    setHolding(true);
    timer.current = window.setTimeout(() => { timer.current = undefined; setHolding(false); onDone(); }, SERIOUS_APPROVAL.holdMs);
  };
  const keyboard = guardKeyboard(armed, onDone);
  return (
    <Tooltip label={SERIOUS_APPROVAL.copy.holdHint}>
      <button ref={ref} type="button" data-testid="approval-hold" data-hold-allow data-holding={holding || undefined} disabled={disabled}
        onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
        onClick={(e) => { if (e.detail === 0) keyboard(e); }}
        className={cn('relative inline-flex h-control-sm select-none items-center justify-center overflow-hidden whitespace-nowrap rounded-control bg-error px-3 text-sm font-medium text-error-contrast transition-quick hover:bg-error/90 active:bg-error/90 focus-ring disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100', className)}>
        {/* The fill is a transform (scaleX from the left), never a width: it runs the hold time linear, and lets go at the exit speed. */}
        <span aria-hidden className="pointer-events-none absolute inset-0 origin-left bg-error-contrast/30"
          style={{ transform: holding ? 'scaleX(1)' : 'scaleX(0)', transition: holding ? `transform ${SERIOUS_APPROVAL.holdMs}ms linear` : 'transform var(--idx-motion-fast) var(--ease-in)' }} />
        <span className="relative">{holding ? SERIOUS_APPROVAL.copy.holding : SERIOUS_APPROVAL.copy.hold}</span>
      </button>
    </Tooltip>
  );
});
