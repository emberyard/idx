import { ChevronLeft, ChevronRight } from 'lucide-react';
import { CHAT_HISTORY, keysFor } from '#config';
import { cn } from '../lib/cn';
import { IconButton, Tooltip } from '../ui';
import { useHistoryAvailability, useHistoryStep } from './useHistoryNav';

/**
 * ticket 697: small Back / Forward buttons at the start of the chat header. Still shown (so nothing moves) when there is
 * nowhere to go; the tooltip names the key. A press never takes focus from the message box.
 */
export function HistoryButtons({ className }: { className?: string | undefined }) {
  const can = useHistoryAvailability();
  const step = useHistoryStep();
  const one = (dir: -1 | 1) => {
    const ok = dir === -1 ? can.back : can.forward;
    const label = dir === -1 ? CHAT_HISTORY.copy.back : CHAT_HISTORY.copy.forward;
    return (
      <Tooltip label={ok ? label : dir === -1 ? CHAT_HISTORY.copy.nothingBack : CHAT_HISTORY.copy.nothingForward} keys={keysFor(dir === -1 ? 'history.back' : 'history.forward')} side="bottom">
        <IconButton label={label} size="xs" variant="ghost-muted" data-history={dir === -1 ? 'back' : 'forward'} aria-disabled={!ok}
          className={cn(!ok && 'opacity-(--idx-effect-disabled-opacity) hover:bg-transparent hover:text-muted-foreground active:bg-transparent')}
          onMouseDown={(e) => e.preventDefault()} onClick={() => { if (ok) step(dir); }}>
          {dir === -1 ? <ChevronLeft /> : <ChevronRight />}
        </IconButton>
      </Tooltip>
    );
  };
  return <span role="group" aria-label="Chat history" className={cn('flex shrink-0 items-center', className)}>{one(-1)}{one(1)}</span>;
}
