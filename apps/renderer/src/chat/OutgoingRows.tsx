import { SEND_LATENCY } from '#config';
import { redactCliOutput } from '@idx/protocol/observability';
import { plainSendFailure, plainStop } from '../lib/plainError';
import { useEffect, useMemo, useState } from 'react';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { NO_OUTGOING, type Outgoing, visibleOutgoing } from '../store/outgoing';
import { Button, Tooltip } from '../ui';
import { BubbleAttachments } from './BubbleAttachments';
import { SentText } from './SentText';

/** ticket 663: the window's own copies of messages on their way (`outKey`: the chat id, or the draft's key), in the chat's own bubble style. */
export function OutgoingRows({ outKey, sessionId }: { outKey: string; sessionId: string | null }) {
  const list = useIdx((s) => s.outgoing[outKey] ?? NO_OUTGOING);
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const shown = useMemo(() => visibleOutgoing(list, messages), [list, messages]);
  if (shown.length === 0) return null;
  // Ticket 777: several copies can be waiting. One Retry, on the oldest, sends them in order.
  const retryId = shown.find((o) => o.state === 'failed')?.id ?? null;
  return <>{shown.map((o) => <OutgoingBubble key={o.id} outKey={outKey} out={o} retry={o.id === retryId} />)}</>;
}

/** True while this key has a copy on its way or one that did not go (the chat is not empty). */
export const useHasOutgoing = (outKey: string): boolean => useIdx((s) => (s.outgoing[outKey]?.length ?? 0) > 0);

function OutgoingBubble({ outKey, out, retry }: { outKey: string; out: Outgoing; retry: boolean }) {
  const actions = useActions();
  const failed = out.state === 'failed';
  // The status line waits a moment: a quick send never flickers a "Sending…" under the bubble.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (failed) return;
    setSlow(false);
    const t = window.setTimeout(() => setSlow(true), Math.max(0, SEND_LATENCY.startingAfterMs - (Date.now() - out.at)));
    return () => window.clearTimeout(t);
  }, [failed, out.at]);
  // ticket 1434: the reason is shown in plain words; the hover keeps the detail, with the CLI's launch line and secrets removed.
  const error = out.error ? redactCliOutput(plainSendFailure(out.error)) : '';
  const images = out.attachments.filter((a) => a.kind === 'image').map((a) => a.path);
  return (
    <div data-outgoing={out.state} data-outgoing-id={out.id} className="flex items-center justify-end [[data-user-row]+&]:-mt-3 animate-message-in">
      <div className="flex min-w-0 max-w-bubble-max flex-col items-end gap-1">
        <div data-bubble data-testid="user-message" className={cn('relative flex min-w-0 max-w-full flex-col gap-2 break-words text-pretty rounded-xl bg-message px-3.5 py-2.5 text-read', failed && 'border border-error')}>
          <BubbleAttachments paths={images} />
          <SentText text={out.text} />
        </div>
        {failed ? (
          <div role="status" className="flex flex-wrap items-center justify-end gap-1 px-1 text-xs text-error-foreground">
            {error ? (
              <Tooltip label={error} className="min-w-0">
                <span data-outgoing-error aria-description={error}>{`${SEND_LATENCY.copy.failed} · ${plainStop(error)}`}</span>
              </Tooltip>
            ) : <span data-outgoing-error className="min-w-0">{SEND_LATENCY.copy.failed}</span>}
            {retry ? <Tooltip label={SEND_LATENCY.copy.retryHint}>
              <Button data-outgoing-retry size="sm" variant="secondary" onClick={() => void actions.retryOutgoing(outKey, out.id)}>{SEND_LATENCY.copy.retry}</Button>
            </Tooltip> : null}
            <Tooltip label={SEND_LATENCY.copy.editHint}>
              <Button data-outgoing-edit size="sm" variant="ghost" onClick={() => actions.editOutgoing(outKey, out.id)}>{SEND_LATENCY.copy.edit}</Button>
            </Tooltip>
          </div>
        ) : slow ? (
          <span role="status" data-outgoing-starting={out.starting || undefined} className="px-1 text-xs text-muted-foreground">
            {out.starting ? SEND_LATENCY.copy.starting(out.cli) : SEND_LATENCY.copy.sending}
          </span>
        ) : null}
      </div>
    </div>
  );
}
