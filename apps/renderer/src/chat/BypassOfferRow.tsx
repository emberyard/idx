import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import type { NoticePart } from '@idx/protocol/schemas';
import { useState } from 'react';
import { useClient } from '../store/context';
import { Button, toast, Tooltip } from '../ui';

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
    <div data-bypass-offer={offer.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-1 text-xs text-muted-foreground">
      {offer.answer === undefined ? (
        <>
          <Tooltip label={C.offerHint} className="min-w-0">
            <span aria-description={C.offerHint}>{C.offer(offer.label, offer.project)}</span>
          </Tooltip>
          <Button size="sm" variant="quiet" disabled={busy} onClick={() => answer(true)}>{C.offerYes}</Button>
          <Button size="sm" variant="quiet" disabled={busy} onClick={() => answer(false)}>{C.offerNo}</Button>
        </>
      ) : <span data-bypass-offer-answer={offer.answer} className="min-w-0">{offer.answer === 'yes' ? C.offerDoneYes(offer.label) : C.offerDoneNo}</span>}
    </div>
  );
}
