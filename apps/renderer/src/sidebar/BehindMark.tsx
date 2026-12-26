import { BACKGROUND_WORK } from '#config';
import { Layers } from 'lucide-react';
import { useBackgroundCount } from '../chat/backgroundCount';
import { Tooltip } from '../ui';

/**
 * The work behind a chat, on its sidebar row: one quiet count (never a row of its own under the chat), the names on hover. It reads the one
 * count the thread and Details read. Nothing when nothing runs; a chat that needs the person keeps the only loud mark.
 */
export function BehindMark({ sessionId }: { sessionId: string }) {
  const c = useBackgroundCount(sessionId);
  if (c.running === 0) return null;
  const tip = BACKGROUND_WORK.rowTip(c.runningNames, c.finishedNames);
  return (
    <Tooltip bare label={tip}>
      <span data-behind-mark={c.running} role="img" aria-label={tip} data-reveal-out
        className="inline-flex max-w-full shrink-0 items-center justify-end gap-0.5 text-xs tabular-nums text-sidebar-subtle-foreground">
        <Layers aria-hidden className="size-icon-sm" />{c.running}
      </span>
    </Tooltip>
  );
}

/** Whether a chat has work running behind it (the row shows the count where its age was). */
export const useHasBehind = (sessionId: string): boolean => useBackgroundCount(sessionId).running > 0;
