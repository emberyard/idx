import { REPLY_CARD } from '#config';
import { useState } from 'react';
import { toast } from '../ui';
import { useClient, useIdx } from '../store/context';
import { useTurn } from '../store/useTurn';
import { Button } from '../ui';

/**
 * ticket 1183 (R2-13): a chat that waits on a reply in plain words (no approval card, no question form) said Needs you in the header and the
 * sidebar but showed nothing to act on under the answer. One compact card: Go ahead or Not now, each sent as the short reply it says. Typing
 * a longer answer in the message box still works.
 */
export function ReplyCard({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const turn = useTurn(sessionId);
  const pending = useIdx((s) => (s.permissions[sessionId]?.length ?? 0) > 0);
  const [busy, setBusy] = useState(false);
  // R3-02: the card is this chat's own wait. A question on another chat never paints here.
  if (turn?.cause !== 'question' || pending) return null;
  const reply = (text: string) => {
    setBusy(true);
    void client.call('session.send', { sessionId, text, attachments: [] })
      .catch((e: unknown) => toast({ title: REPLY_CARD.failed, description: e instanceof Error ? e.message : String(e), tone: 'error' }))
      .finally(() => setBusy(false));
  };
  return (
    <section aria-label={REPLY_CARD.title} data-reply-card={sessionId} className="transcript-card flex items-center gap-2 bg-card px-3 py-2.5">
      <h3 className="min-w-0 flex-1 card-title">{REPLY_CARD.title}</h3>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => reply(REPLY_CARD.notNowText)}>{REPLY_CARD.notNow}</Button>
      <Button size="sm" variant="primary" disabled={busy} onClick={() => reply(REPLY_CARD.goAheadText)}>{REPLY_CARD.goAhead}</Button>
    </section>
  );
}
