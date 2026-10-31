import { KEEP_AWAKE } from '#config';
import { Coffee } from 'lucide-react';
import { useEffect, useState } from 'react';
import { preload } from '../host/preload';
import { Tooltip } from '../ui';

/**
 * ticket 699: a quiet note in the top bar while the app is keeping the Mac awake for running chats or background jobs. Main decides and holds the
 * blocker; this only shows what it reports. Nothing to click: the setting is Settings > General. Absent when not holding.
 */
export function KeepAwakeNote({ compact = false }: { compact?: boolean }) {
  const [note, setNote] = useState<{ holding: boolean; chats: number; jobs: number } | null>(null);
  useEffect(() => preload().onKeepAwake(setNote), []);
  if (!note?.holding) return null;
  const why = KEEP_AWAKE.copy.indicatorTitle(note.chats, note.jobs);
  return (
    <Tooltip label={why}>
      <span data-keep-awake data-chats={note.chats} data-jobs={note.jobs} role="status" aria-label={why}
        className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <Coffee aria-hidden className="size-icon-sm" />{compact ? null : KEEP_AWAKE.copy.indicatorText}
      </span>
    </Tooltip>
  );
}
