import { SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { forwardRef, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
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
    <button ref={ref} type="button" data-testid="approval-hold" data-hold-allow data-holding={holding || undefined} disabled={disabled} title={SERIOUS_APPROVAL.copy.holdHint}
      onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onClick={(e) => { if (e.detail === 0) keyboard(e); }}
      className={cn('relative inline-flex h-control-sm select-none items-center justify-center overflow-hidden whitespace-nowrap rounded-control bg-error px-3 text-sm font-medium text-error-contrast transition-quick hover:bg-error/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100', className)}>
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 bg-error-contrast/30"
        style={{ width: holding ? '100%' : '0%', transition: holding ? `width ${SERIOUS_APPROVAL.holdMs}ms linear` : 'width 160ms ease-out' }} />
      <span className="relative">{holding ? SERIOUS_APPROVAL.copy.holding : SERIOUS_APPROVAL.copy.hold}</span>
    </button>
  );
});
