import { formatFindCode, PHONE_FIND } from '@idx/protocol/config-phone-find';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog, DialogFooter, toast } from '../ui';

const F = PHONE_FIND.copy;
type FindRequest = NonNullable<PhoneRemoteStatus['findRequest']>;
/** Escape and the scrim call this: they never answer. Stable, so the dialog does not re-register on every render. */
const ignoreClose = (): void => undefined;

/** The digits as a screen reader should say them: one by one, a pause between the two groups ("4 8 2, 9 1 3"). */
export function spokenFindCode(code: string): string {
  return formatFindCode(code).split(' ').map((g) => g.split('').join(' ')).join(', ');
}

/** The pending find request, from `phone.status` and every `phone.changed`; null once it is answered, gone or past `expiresAt`. */
function useFindRequest(): [FindRequest | null, (s: PhoneRemoteStatus) => void] {
  const client = useClient();
  const [request, setRequest] = useState<FindRequest | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let stop = false;
    const read = () => {
      void client.call('phone.status', {}).then((s) => { if (!stop) setRequest(s?.findRequest ?? null); }, () => undefined);
    };
    read();
    const offChanged = client.on('phone.changed', (s) => setRequest(s.findRequest ?? null));
    // A host that restarted may hold (or have dropped) a request this window never heard about.
    const offStatus = client.onStatus((st) => { if (st === 'open') read(); });
    return () => { stop = true; offChanged(); offStatus(); };
  }, [client]);
  useEffect(() => {
    if (!request) return undefined;
    setNow(Date.now());
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, request.expiresAt - Date.now()));
    return () => clearTimeout(t);
  }, [request]);
  return [request && request.expiresAt > now ? request : null, (s) => setRequest(s.findRequest ?? null)];
}

/**
 * ticket 1356: a phone on this Wi-Fi asks to pair. The Mac shows the same 6-digit code as the phone; only Allow here pairs it.
 * Escape and a click outside do nothing, and focus starts on the code (not a button), so a stray key never allows or refuses a phone.
 */
export function PhoneFindPrompt() {
  const client = useClient();
  const [request, apply] = useFindRequest();
  const [busy, setBusy] = useState<string | null>(null);
  const codeRef = useRef<HTMLParagraphElement>(null);
  // The last request stays on screen while the dialog animates out, so the title does not go blank.
  const lastRef = useRef<FindRequest | null>(null);
  if (request) lastRef.current = request;
  const shown = request ?? lastRef.current;
  const answer = async (allow: boolean) => {
    if (!request) return;
    setBusy(request.id);
    try {
      apply(await client.call('phone.find.answer', { id: request.id, allow }));
    } catch (e) {
      toast({ title: F.promptTitle(request.name), description: errorMessage(e), tone: 'error' });
    }
    setBusy(null);
  };
  return (
    <Dialog open={request !== null} onOpenChange={ignoreClose} title={shown ? F.promptTitle(shown.name) : ''} variant="confirm" initialFocusRef={codeRef}>
      {shown ? (
        <div className="flex flex-col items-center gap-3 px-4 pt-5" data-testid="phone-find-prompt" data-request={shown.id}>
          <p ref={codeRef} tabIndex={-1} role="img" aria-label={spokenFindCode(shown.code)} data-testid="phone-find-code"
            className="page-title font-mono tabular-nums whitespace-nowrap outline-none">{formatFindCode(shown.code)}</p>
          <p className="type-ui text-center text-muted-foreground">{F.promptBody}</p>
        </div>
      ) : null}
      <DialogFooter>
        <Button variant="secondary" data-testid="phone-find-deny" disabled={busy !== null || !request} onClick={() => void answer(false)}>{F.notThisPhone}</Button>
        <Button variant="primary" data-testid="phone-find-allow" disabled={busy !== null || !request} onClick={() => void answer(true)}>{F.allow}</Button>
      </DialogFooter>
    </Dialog>
  );
}
