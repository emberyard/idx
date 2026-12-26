import { SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { HOLD_ALLOW } from '@idx/tokens';
import { forwardRef, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { Tooltip } from '../ui/Tooltip';
import { guardKeyboard } from './cardFocus';
import { KeyHint, KEYS } from '../approval/parts';
import { Button } from '../ui';

/**
 * Allow for a serious request: press and hold for `SERIOUS_APPROVAL.holdMs`. The button is the strong neutral primary
 * A fill runs across it while the pointer is held. Red stays on the risk word. Letting
 * go early (or leaving the button) sends nothing. A keyboard press (Enter or Space, a click with `detail === 0`) allows at once
 * once the card is armed: the person already pressed Review and moved focus here on purpose, and holding a key is not possible
 * for everyone (same reasoning as VoiceOver's plain tap in the iPhone app).
 */
export const HoldAllow = forwardRef<HTMLButtonElement, { onDone: () => void; armed: () => boolean; disabled?: boolean; className?: string; size?: 'md' | 'sm'; /** The key drawn on it; none where that key belongs to the page. */ keys?: string | null }>(function HoldAllow({ onDone, armed, disabled, className, size = 'md', keys = KEYS.allow }, ref) {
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
      <Button ref={ref} variant="primary" size={size} data-testid="approval-hold" data-hold-allow data-holding={holding || undefined} disabled={disabled}
        onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
        onClick={(e) => { if (e.detail === 0) keyboard(e); }}
        className={cn('relative overflow-hidden', className)}>
        {/* The fill is a transform (scaleX from the left), never a width. The hold length is the attention token (the same 1200 ms as holdMs); letting go uses the exit token. */}
        <span aria-hidden className={cn('pointer-events-none absolute inset-0 origin-left', HOLD_ALLOW.fillClass, holding ? 'hold-fill' : 'hold-release')}
          style={{ transform: holding ? 'scaleX(1)' : 'scaleX(0)' }} />
        <span className="relative">{holding ? SERIOUS_APPROVAL.copy.holding : SERIOUS_APPROVAL.copy.hold} {keys ? <KeyHint keys={keys} tone="on-primary" /> : null}</span>
      </Button>
    </Tooltip>
  );
});
