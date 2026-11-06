import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import type { NoticePart } from '@idx/protocol/schemas';
import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useClient } from '../store/context';
import { Button, toast } from '../ui';

const C = BYPASS_HELD.copy;

/**
 * ticket 739: the one quiet proposal after he allowed the same held kind 3 times in a project: "Stop asking for <kind> in <project>?".
 * Two plain buttons, never focused by itself, never answered by a key; once answered the row says what he chose.
 */
export function BypassOfferRow({ part, sessionId, messageId }: { part: NoticePart & { bypassOffer: NonNullable<NoticePart['bypassOffer']> }; sessionId: string; messageId: string }) {
  const client = useClient();
  const [busy, setBusy] = useState(false);
  const offer = part.bypassOffer;
  const answer = (accept: boolean) => {
    setBusy(true);
    void client.call('approvals.bypassOffer', { sessionId, messageId, accept }).then(
      () => setBusy(false),
      (e: unknown) => { setBusy(false); toast({ title: "Answer wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }); },
    );
  };
  return (
    <div data-bypass-offer={offer.key} className="transcript-card flex flex-wrap items-center gap-2 border-border bg-card px-3 py-2 text-xs text-muted-foreground">
      <ShieldCheck aria-hidden className="size-icon-sm shrink-0" />
      {offer.answer === undefined ? (
        <>
          <span className="min-w-0" title={C.offerHint}>{C.offer(offer.label, offer.project)}</span>
          <Button size="xs" variant="outline" disabled={busy} onClick={() => answer(true)}>{C.offerYes}</Button>
          <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => answer(false)}>{C.offerNo}</Button>
        </>
      ) : <span data-bypass-offer-answer={offer.answer} className="min-w-0">{offer.answer === 'yes' ? C.offerDoneYes(offer.label) : C.offerDoneNo}</span>}
    </div>
  );
}
