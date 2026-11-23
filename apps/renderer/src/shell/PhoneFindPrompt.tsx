import { formatFindCode, PHONE_FIND } from '@idx/protocol/config-phone-find';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog, DialogFooter, toast } from '../ui';

const F = PHONE_FIND.copy;
type FindRequest = NonNullable<PhoneRemoteStatus['findRequest']>;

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

/** How long the closing dialog animates before a later request may open (so a click meant for one never lands on the next). */
const SWAP_GAP_MS = 300;

/** The name as plain text: control and format characters out, capped (the host does the same; this never trusts it). */
export function plainPhoneName(name: string): string {
  const clean = name.replace(/[\t\n\r\v\f\p{Zl}\p{Zp}]/gu, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  const cut = [...clean].slice(0, PHONE_FIND.nameShownMax).join('');
  return cut.length < clean.length ? `${cut}…` : cut;
}

/**
 * ticket 1356: a phone on this Wi-Fi asks to pair. The Mac shows three numbers (the exchange's code and two decoys, in random order; the
 * window never learns which is real); the owner clicks the one his phone shows, or "None of these". Only the real one pairs; the host
 * decides. The three are equal buttons (same look, none primary, none focused first): focus starts on the instruction.
 * - R4-9: one request owns the dialog until it is answered or ends; a later one never replaces it on screen. It opens only after this one
 *   has closed (a short gap), and its buttons enable only after `PHONE_FIND.armMs` on screen.
 * - R4-10: Escape, a click outside and "Not now" close it without a refusal against the phone. The title is fixed wording; the phone's
 *   name is shown only as quoted plain text under it. It stays in front of every other dialog (`inFront`).
 */
export function PhoneFindPrompt() {
  const client = useClient();
  const [request, apply] = useFindRequest();
  const [owned, setOwned] = useState<FindRequest | null>(null);
  const [armed, setArmed] = useState(false);
  const [gapUntil, setGapUntil] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const bodyRef = useRef<HTMLParagraphElement>(null);
  // The owned request stays drawn while the dialog animates out, so the content does not go blank.
  const lastRef = useRef<FindRequest | null>(null);
  if (owned) lastRef.current = owned;
  const shown = owned ?? lastRef.current;

  useEffect(() => {
    if (owned && request?.id !== owned.id) {
      // The owned request ended (answered, gone, expired): close; a different one waits for the gap.
      setOwned(null);
      setArmed(false);
      setGapUntil(Date.now() + SWAP_GAP_MS);
      return undefined;
    }
    if (!owned && request) {
      const wait = gapUntil - Date.now();
      if (wait > 0) {
        const t = setTimeout(() => setGapUntil(0), wait);
        return () => clearTimeout(t);
      }
      setOwned(request);
    }
    return undefined;
  }, [request, owned, gapUntil]);
  useEffect(() => {
    if (!owned) return undefined;
    setArmed(false);
    const t = setTimeout(() => setArmed(true), PHONE_FIND.armMs);
    return () => clearTimeout(t);
  }, [owned]);

  const run = async (id: string, call: () => Promise<PhoneRemoteStatus>) => {
    setBusy(id);
    try {
      apply(await call());
    } catch (e) {
      toast({ title: F.promptTitle, description: errorMessage(e), tone: 'error' });
    }
    setBusy(null);
  };
  const answer = (pick: string | null) => { if (owned && armed) void run(owned.id, () => client.call('phone.find.answer', { id: owned.id, pick })); };
  const later = () => { if (owned) void run(owned.id, () => client.call('phone.find.later', { id: owned.id })); };
  const off = busy !== null || !owned || !armed;
  return (
    <Dialog open={owned !== null} onOpenChange={(open) => { if (!open) later(); }} title={F.promptTitle} variant="confirm" initialFocusRef={bodyRef} inFront>
      {shown ? (
        <div key={shown.id} className="flex flex-col gap-4 px-4 pt-2" data-testid="phone-find-prompt" data-request={shown.id} data-armed={armed ? '1' : '0'}>
          <p className="type-ui text-muted-foreground" data-testid="phone-find-name">{F.promptName}: <span className="text-foreground">“{plainPhoneName(shown.name)}”</span></p>
          <p ref={bodyRef} tabIndex={-1} className="type-ui text-muted-foreground outline-none">{F.promptBody}</p>
          <div role="group" aria-label={F.promptBody} className="grid grid-cols-3 gap-2" data-testid="phone-find-choices">
            {shown.choices.map((c) => (
              <Button key={c} variant="secondary" data-testid="phone-find-choice" data-choice={c} aria-label={spokenFindCode(c)} disabled={off}
                className="w-full" onClick={() => answer(c)}><span className="type-stat font-mono tabular-nums">{formatFindCode(c)}</span></Button>
            ))}
          </div>
        </div>
      ) : null}
      <DialogFooter>
        <Button variant="quiet" data-testid="phone-find-later" disabled={busy !== null || !owned} onClick={later}>{F.notNow}</Button>
        <Button variant="quiet" data-testid="phone-find-none" disabled={off} onClick={() => answer(null)}>{F.noneOfThese}</Button>
      </DialogFooter>
    </Dialog>
  );
}
