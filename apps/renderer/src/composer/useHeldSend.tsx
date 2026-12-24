import { COMPOSER } from '#config';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../ui';
import type { useAttachments } from './attachments';

/**
 * ticket 1925: Enter while a file of this chat is still being prepared. The message goes when the file is in. A file that takes too long
 * ends the wait: the message stays in the box, with the reason and Send without it. Leaving the chat ends the wait too.
 */
export function useHeldSend<A>(att: ReturnType<typeof useAttachments>, key: string, send: (args: A) => void) {
  const [held, setHeld] = useState<{ args: A; key: string; refusals: number; stuck: boolean } | null>(null);
  const busy = held !== null && att.busy(held.key);
  const sendRef = useRef(send);
  sendRef.current = send;
  // `att` is a new object on every render: kept in a ref, or any redraw of the box would start the wait over and it would never end.
  const attRef = useRef(att);
  attRef.current = att;
  useEffect(() => {
    if (!held) return undefined;
    if (held.key !== key) { setHeld(null); return undefined; }
    if (busy) {
      if (held.stuck) return undefined;
      const t = window.setTimeout(() => setHeld((h) => (h ? { ...h, stuck: true } : h)), COMPOSER.attachWaitMs);
      return () => window.clearTimeout(t);
    }
    setHeld(null);
    // Not sent after a long wait, or when one of the files could not be attached (its toast says why).
    if (!held.stuck && held.refusals === attRef.current.refusals(key)) sendRef.current(held.args);
    return undefined;
  }, [held, key, busy]);
  const shown = held && held.key === key && busy ? held : null;
  return {
    /** True when the send is held: the caller stops there. */
    hold(args: A): boolean {
      if (!att.busy(key)) return false;
      setHeld({ args, key, refusals: att.refusals(key), stuck: false });
      return true;
    },
    line: shown ? (
      <p data-send-held role="status" className="flex flex-wrap items-center gap-2 px-4 pt-2 text-xs text-muted-foreground">
        <span className="min-w-0">{shown.stuck ? COMPOSER.attachStuck : COMPOSER.sendWhenAttached}</span>
        {shown.stuck ? <Button size="sm" variant="quiet" data-send-without onClick={() => { att.giveUp(key); setHeld(null); sendRef.current(shown.args); }}>{COMPOSER.sendWithoutIt}</Button> : null}
      </p>
    ) : null,
  };
}
