import { SEND_LATENCY, WORDS } from '#config';
import { redactCliOutput } from '@idx/protocol/observability';
import { useEngine } from '../app/engine';
import { plainSendFailure, plainStop } from '../lib/plainError';
import { ChevronRight, RotateCw, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useActions, useIdx } from '../store/context';
import { NO_OUTGOING, type Outgoing, splitStale, visibleOutgoing } from '../store/outgoing';
import { Button, Popover, Tooltip } from '../ui';
import { BubbleAttachments } from './BubbleAttachments';
import { SentText } from './SentText';
import { useMessageFacts } from './useMessageFacts';

/** Ticket 1659: the copies still worth showing, split into old failures (folded above the last turn) and the rest (at the bottom). */
function useOutgoingSplit(outKey: string, sessionId: string | null) {
  const list = useIdx((s) => s.outgoing[outKey] ?? NO_OUTGOING);
  const messages = useMessageFacts(sessionId);
  return useMemo(() => {
    const shown = visibleOutgoing(list, messages);
    // Ticket 777: several copies can be waiting. One Retry, on the oldest, sends them in order.
    // Ticket 1668: the oldest can sit in the folded "not sent" line; the bubbles on screen then get their own Retry (on their oldest),
    // never only Edit and Discard.
    const split = splitStale(shown, messages);
    const firstFailed = (rows: readonly Outgoing[]): string | null => rows.find((o) => o.state === 'failed')?.id ?? null;
    return { ...split, retryId: firstFailed(split.stale), freshRetryId: firstFailed(split.fresh) };
  }, [list, messages]);
}

/** ticket 663: the window's own copies of messages on their way (`outKey`: the chat id, or the draft's key), in the chat's own bubble style. */
export function OutgoingRows({ outKey, sessionId }: { outKey: string; sessionId: string | null }) {
  const { fresh, freshRetryId } = useOutgoingSplit(outKey, sessionId);
  if (fresh.length === 0) return null;
  return <>{fresh.map((o) => <OutgoingBubble key={o.id} outKey={outKey} out={o} retry={o.id === freshRetryId} />)}</>;
}

/** Ticket 1659: one quiet line for failed sends the chat has moved past; Show opens them in place with Retry, Edit and Discard. */
export function StaleNotSent({ outKey, sessionId }: { outKey: string; sessionId: string | null }) {
  const { stale, retryId } = useOutgoingSplit(outKey, sessionId);
  const [open, setOpen] = useState(false);
  if (stale.length === 0) return null;
  return (
    <div data-testid="stale-not-sent" className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>{SEND_LATENCY.copy.staleFold(stale.length)}</span>
        <Button data-testid="stale-not-sent-toggle" size="sm" variant="quiet" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? SEND_LATENCY.copy.staleHide : SEND_LATENCY.copy.staleShow}
        </Button>
      </div>
      {open ? stale.map((o) => <OutgoingBubble key={o.id} outKey={outKey} out={o} retry={o.id === retryId} />) : null}
    </div>
  );
}

/** True while this key has a copy on its way or one that did not go (the chat is not empty). */
export const useHasOutgoing = (outKey: string): boolean => useIdx((s) => (s.outgoing[outKey]?.length ?? 0) > 0);

function OutgoingBubble({ outKey, out, retry }: { outKey: string; out: Outgoing; retry: boolean }) {
  const actions = useActions();
  const failed = out.state === 'failed';
  const silent = useEngine((s) => s.down !== null);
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
        <div data-bubble data-testid="user-message" className="relative flex min-w-0 max-w-full flex-col gap-2 break-words text-pretty rounded-xl bg-message px-4 py-2 text-read">
          <BubbleAttachments paths={images} />
          <SentText text={out.text} />
        </div>
        {failed ? (
          <div role="status" data-outgoing-failed className="flex flex-col items-end gap-1.5 pt-1 text-error-foreground">
            <div className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1 type-meta font-semibold text-error-foreground"><TriangleAlert aria-hidden className="size-icon-sm shrink-0" />{SEND_LATENCY.copy.failed}</span>
              {error ? <Reason error={error} /> : null}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {retry ? <Tooltip label={SEND_LATENCY.copy.retryHint}>
                <Button look="action" data-outgoing-retry size="sm" variant="primary" onClick={() => void actions.retryOutgoing(outKey, out.id)}><RotateCw aria-hidden className="size-icon-sm!" />{SEND_LATENCY.copy.retry}</Button>
              </Tooltip> : null}
              <Tooltip label={SEND_LATENCY.copy.editHint}>
                <Button look="action" data-outgoing-edit size="sm" variant="quiet" onClick={() => actions.editOutgoing(outKey, out.id)}>{SEND_LATENCY.copy.edit}</Button>
              </Tooltip>
              <Tooltip label={SEND_LATENCY.copy.discardHint}>
                <Button look="action" data-outgoing-discard size="sm" variant="quiet" onClick={() => actions.discardOutgoing(outKey, out.id)}>{SEND_LATENCY.copy.discard}</Button>
              </Tooltip>
            </div>
          </div>
        ) : silent && !out.handed ? (
          <div role="status" data-outgoing-waiting className="flex flex-wrap items-center justify-end gap-1 px-1 text-xs text-muted-foreground">
            <span>{SEND_LATENCY.copy.waiting}</span>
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

/** Why it did not go, in a few words; a press shows the whole answer (the launch line and secrets already removed). */
function Reason({ error }: { error: string }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Tooltip label={WORDS.engine.showDetails} className="min-w-0">
        <Button ref={anchor} size="sm" variant="quiet" look="text" data-outgoing-error aria-description={error} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="min-w-0 gap-1 type-meta">
          <span className="min-w-0 truncate">{plainStop(error)}</span>
          <ChevronRight aria-hidden className="size-icon-sm! shrink-0" />
        </Button>
      </Tooltip>
      <Popover anchorRef={anchor} open={open} onOpenChange={setOpen} label={WORDS.engine.showDetails} side="top" align="end">
        <p data-outgoing-details className="max-w-96 whitespace-pre-wrap break-words p-2 text-sm text-foreground">{error}</p>
      </Popover>
    </>
  );
}
