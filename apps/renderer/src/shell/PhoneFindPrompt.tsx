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
 * ticket 1356: a phone on this Wi-Fi asks to pair. The Mac shows three numbers (the exchange's code and two decoys, in random order; the
 * window never learns which is real); the owner clicks the one his phone shows, or "None of these". Only the real one pairs; the host
 * decides. The three are equal buttons (same look, none primary, none focused first): focus starts on the instruction, so a stray Enter or
 * Space presses nothing. Escape and a click outside do nothing. The prompt stays in front of every other dialog (`inFront`).
 */
export function PhoneFindPrompt() {
  const client = useClient();
  const [request, apply] = useFindRequest();
  const [busy, setBusy] = useState<string | null>(null);
  const bodyRef = useRef<HTMLParagraphElement>(null);
  // The last request stays on screen while the dialog animates out, so the title does not go blank.
  const lastRef = useRef<FindRequest | null>(null);
  if (request) lastRef.current = request;
  const shown = request ?? lastRef.current;
  const answer = async (pick: string | null) => {
    if (!request) return;
    setBusy(request.id);
    try {
      apply(await client.call('phone.find.answer', { id: request.id, pick }));
    } catch (e) {
      toast({ title: F.promptTitle(request.name), description: errorMessage(e), tone: 'error' });
    }
    setBusy(null);
  };
  const off = busy !== null || !request;
  return (
    <Dialog open={request !== null} onOpenChange={ignoreClose} title={shown ? F.promptTitle(shown.name) : ''} variant="confirm" initialFocusRef={bodyRef} inFront>
      {shown ? (
        <div className="flex flex-col gap-4 px-4 pt-2" data-testid="phone-find-prompt" data-request={shown.id}>
          <p ref={bodyRef} tabIndex={-1} className="type-ui text-muted-foreground outline-none">{F.promptBody}</p>
          <div role="group" aria-label={F.promptBody} className="grid grid-cols-3 gap-2" data-testid="phone-find-choices">
            {shown.choices.map((c) => (
              <Button key={c} variant="secondary" data-testid="phone-find-choice" data-choice={c} aria-label={spokenFindCode(c)} disabled={off}
                className="w-full" onClick={() => void answer(c)}><span className="type-stat font-mono tabular-nums">{formatFindCode(c)}</span></Button>
            ))}
          </div>
        </div>
      ) : null}
      <DialogFooter>
        <Button variant="quiet" data-testid="phone-find-none" disabled={off} onClick={() => void answer(null)}>{F.noneOfThese}</Button>
      </DialogFooter>
    </Dialog>
  );
}
