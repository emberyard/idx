import { useState } from 'react';
import { notSentWords, SENDING } from '#config';
import { limitWhenLabel } from '@idx/protocol/config-limit-continue';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, Tooltip } from '../ui';
import { BubbleAttachments } from './BubbleAttachments';
import { SentText } from './SentText';
import type { TimelineItem } from './timeline';

/**
 * ticket 1878: a message the agent never read, where it was sent. It goes only when the person says so (or at the limit reset the row names).
 * The host's record is the row, so every window shows the same one.
 */
export function PausedRow({ item, sessionId }: { item: Extract<TimelineItem, { kind: 'user' }>; sessionId: string }) {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const paused = item.paused!;
  // "Resume all" sits on the newest paused row only, and only when there is more than one.
  const all = useIdx((s) => {
    const rows = (s.messages[sessionId] ?? EMPTY_MESSAGES).filter((m) => m.paused !== undefined);
    return rows.length > 1 && rows.at(-1)!.id === item.id;
  });
  const run = (act: () => Promise<unknown>) => { setBusy(true); void act().finally(() => setBusy(false)); };
  return (
    <div data-paused-id={item.id} data-testid="paused-message" className="flex flex-col items-end gap-1">
      <div data-bubble data-testid="user-message" className="flex min-w-0 max-w-bubble-max flex-col gap-2 break-words rounded-xl border border-dashed border-border bg-message px-4 py-2.5 text-read text-foreground">
        <BubbleAttachments paths={item.images} names={item.imageNames} />
        <SentText text={item.text} muted />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1 text-xs text-muted-foreground">
        <Tooltip label={paused.reason} className="min-w-0">
          <span data-testid="paused-state" aria-description={paused.reason} className="px-1 tabular-nums">
            {notSentWords(paused.reason) ?? (paused.resumeAt !== undefined ? SENDING.paused.sendsAt(limitWhenLabel(paused.resumeAt)) : SENDING.paused.label)}
          </span>
        </Tooltip>
        <Button size="sm" variant="secondary" data-testid="paused-resume" disabled={busy} onClick={() => run(() => actions.resumePaused(sessionId, item.id))}>{SENDING.paused.resume}</Button>
        {all ? <Button size="sm" variant="quiet" data-testid="paused-resume-all" disabled={busy} onClick={() => run(() => actions.resumePaused(sessionId))}>{SENDING.paused.resumeAll}</Button> : null}
        <Button size="sm" variant="quiet" data-testid="paused-edit" disabled={busy} onClick={() => run(() => actions.withdrawQueued(sessionId, item.id, true))}>{SENDING.paused.edit}</Button>
        <Button size="sm" variant="quiet" data-testid="paused-remove" disabled={busy} onClick={() => run(() => actions.withdrawQueued(sessionId, item.id, false))}>{SENDING.paused.remove}</Button>
      </div>
    </div>
  );
}
