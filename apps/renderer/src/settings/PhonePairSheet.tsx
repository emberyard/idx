import { CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PHONE_ENTRY, UNITS } from '#config';
import { plainPhoneName } from '@idx/protocol/config-phone-find';
import { pairedPhoneName } from '@idx/protocol/config-phone-native';
import type { PhonePairing, PhoneRemoteStatus } from '@idx/protocol/schemas';
import { errorMessage } from '../lib/useAsync';
import { formatAge } from '../lib/format';
import { nightlyFlavor } from '../lib/devMarker';
import { useActions, useClient } from '../store/context';
import { Button, Dialog, DialogFooter } from '../ui';
import { PairingQr } from './PhoneSettings';


type Via = 'tailscale' | 'lan';
/** How a QR can reach this Mac right now (Tailscale when it serves, else the local network), or null. */
export function pairViaOf(s: PhoneRemoteStatus): Via | null {
  if (s.listening === 'off') return null;
  if (s.tailscale.running && s.tailscale.serving === true && s.tailscale.dnsName) return 'tailscale';
  return s.lanUrls.length > 0 || (s.sealedUrls ?? []).length > 0 ? 'lan' : null;
}

/**
 * ticket 1362: PHONE_ENTRY.label, the one way in from the main app (sidebar footer). A small sheet: the QR, one line, and the
 * state (listening on this Wi-Fi, or the problem in Settings ▸ Phone's own words). With a phone paired it names it and offers
 * "Pair another"; with phone access off it offers "Turn on". Settings ▸ Phone stays the place for everything else.
 */
export function PhonePairSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const client = useClient();
  const actions = useActions();
  const [s, setS] = useState<PhoneRemoteStatus | null>(null);
  const [pairing, setPairing] = useState<PhonePairing | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [making, setMaking] = useState(false);
  const [another, setAnother] = useState(false);
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
  const [now, setNow] = useState(() => Date.now());
  const doneRef = useRef<HTMLButtonElement>(null);
  /** A code this sheet made that the Mac still holds: cancelled when the sheet closes or the window goes away (review D-4). */
  const minted = useRef(false);
  const inFlight = useRef(false);

  const cancel = () => {
    if (!minted.current) return;
    minted.current = false;
    void client.call('phone.cancelPairing', {}).catch(() => undefined);
  };
  const show = async (st: PhoneRemoteStatus) => {
    const via = pairViaOf(st);
    if (!via || inFlight.current) return;
    inFlight.current = true;
    setMaking(true);
    try {
      minted.current = true;
      setPairing(await client.call('phone.startPairing', { via }));
      setProblem(null);
    } catch (e) { setProblem(errorMessage(e)); }
    inFlight.current = false;
    setMaking(false);
  };

  useEffect(() => {
    if (!open) { setPairing(null); setProblem(null); setS(null); setAnother(false); cancel(); return undefined; }
    let live = true;
    void client.call('phone.status', {}).then((st) => { if (live) setS(st); }, (e: unknown) => { if (live) setProblem(errorMessage(e)); });
    const off = client.on('phone.changed', (next) => {
      setS((prev) => {
        // A phone just paired and connected: its code is used up (the Mac dropped it). ticket 1365: a pairing still waiting for the phone's
        // first sealed session keeps the sheet as it is (if the phone never finishes, the Mac undoes it).
        if (prev && next.devices.filter((d) => d.seenThisRun).length > prev.devices.filter((d) => d.seenThisRun).length) { setPairing(null); setAnother(false); minted.current = false; }
        // ticket 1369: the Mac ended the shown code (it travelled unencrypted): drop it; a new one is made at once while the sheet is open.
        else if (next.pairCodeEndedAt !== undefined && next.pairCodeEndedAt !== prev?.pairCodeEndedAt) { setPairing(null); minted.current = false; }
        return next;
      });
    });
    return () => { live = false; off(); cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload each time the sheet opens
  }, [open, client]);
  // Review D-4: the window hidden (minimised, closed, another app's full screen) takes the code away; it is made again on return.
  useEffect(() => {
    if (!open) return undefined;
    const onVis = () => {
      const h = document.visibilityState === 'hidden';
      setHidden(h);
      if (h) { setPairing(null); cancel(); }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', cancel);
    return () => { document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', cancel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cancel reads refs only
  }, [open, client]);
  // The QR whenever it is wanted and the Mac can show one: no paired phone has connected since this Mac app started (ticket 1365: an old
  // pairing is not the phone in your hand), or "Pair another". Review D-11: a listener that is still starting comes in through
  // phone.changed and the QR follows then.
  const connected = s?.devices.some((d) => d.seenThisRun === true) ?? false;
  const wanted = open && !hidden && s !== null && s.enabled && (!connected || another);
  useEffect(() => {
    if (wanted && s && !pairing && !problem) void show(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- show is stable in effect
  }, [wanted, s, pairing, problem]);
  useEffect(() => {
    if (!pairing) return undefined;
    const t = setInterval(() => setNow(Date.now()), UNITS.secondMs);
    return () => clearInterval(t);
  }, [pairing]);
  useEffect(() => { if (pairing && now > pairing.expiresAt) { setPairing(null); minted.current = false; } }, [pairing, now]);

  const turnOn = async () => {
    setBusy(true);
    try {
      // Turned on here, in the form this sheet shows: encrypted, on this Wi-Fi (finding included).
      setS(await client.call('phone.configure', { enabled: true, find: true }));
    } catch (e) { setProblem(errorMessage(e)); }
    setBusy(false);
  };

  const via = s ? pairViaOf(s) : null;
  // Review D-11: until the Mac says it listens (or while the code is made), "Starting…", never a problem it does not have.
  const starting = s !== null && s.enabled && !s.error && (s.listening === 'off' || (making && !pairing));
  const state = !s ? (open && !problem ? PHONE_ENTRY.starting : null)
    : !s.enabled ? PHONE_ENTRY.off
    : s.error ?? (starting ? PHONE_ENTRY.starting : via ? PHONE_ENTRY.listening : s.findOn === false ? PHONE_ENTRY.needsFind : PHONE_ENTRY.needsAddress);
  const minutesLeft = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / UNITS.minuteMs)) : 0;
  const ago = (t: number): string => formatAge(Math.max(0, now - t));

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={PHONE_ENTRY.label} initialFocusRef={doneRef}>
      {/* The standard dialog body (the title's own inset), one alignment throughout; the QR keeps its space under the title. */}
      <div className="flex flex-col items-start gap-3 px-4 pt-4" data-testid="phone-pair-sheet">
        {pairing ? (
          <>
            {s && s.devices.length > 0 ? <p className="type-label" data-testid="phone-sheet-pair-another-label">{PHONE_ENTRY.pairAnother}</p> : null}
            <PairingQr matrix={pairing.qr} label={PHONE_ENTRY.label} />
            <p className="type-body" data-testid="phone-sheet-scan">{PHONE_ENTRY.scan}</p>
          </>
        ) : null}
        {/* ticket 1369: one quiet line with a count, never an alert per attempt. */}
        {s?.pairRefusal ? <p className="type-meta text-muted-foreground" role="status" data-testid="phone-sheet-refused">{PHONE_ENTRY.refused(s.pairRefusal.reason, s.pairRefusal.count)}</p> : null}
        {s && s.devices.length > 0 ? (
          <ul className="flex flex-col gap-1" data-testid="phone-sheet-paired">
            {s.devices.map((d) => (
              <li key={d.id} className="type-meta text-muted-foreground" data-testid="phone-sheet-device">
                {PHONE_ENTRY.pairedRow(pairedPhoneName(plainPhoneName(d.name), d.device), ago(d.pairedAt), d.pending ? null : d.lastSeenAt !== undefined ? ago(d.lastSeenAt) : null)}
                {d.pending ? <> · {PHONE_ENTRY.pending}</> : null}
                {d.cannotConnect ? <span className="block" data-testid="phone-sheet-cannot-connect">{PHONE_ENTRY.cannotConnect}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {state ? <p className="type-meta text-muted-foreground" role="status" data-testid="phone-sheet-state">{PHONE_ENTRY.status(state, pairing ? minutesLeft : null)}</p> : null}
        {problem ? <p className="type-meta text-danger-text" role="alert" data-testid="phone-sheet-problem"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{problem}</p> : null}
        {s && s.devices.length === 0 ? <p className="type-meta text-muted-foreground" data-testid="phone-sheet-get-app">{PHONE_ENTRY.getApp(nightlyFlavor())}</p> : null}
      </div>
      <DialogFooter>
        <Button variant="quiet" className="mr-auto" data-testid="phone-sheet-settings" onClick={() => { onOpenChange(false); actions.openSettings('phone'); }}>{PHONE_ENTRY.settings}</Button>
        {s && !s.enabled ? <Button variant="secondary" data-testid="phone-sheet-turn-on" disabled={busy} onClick={() => void turnOn()}>{PHONE_ENTRY.turnOn}</Button> : null}
        {s && s.enabled && connected && !pairing ? <Button variant="secondary" data-testid="phone-sheet-pair-another" disabled={busy || making || !via} onClick={() => { setProblem(null); setAnother(true); }}>{PHONE_ENTRY.pairAnother}</Button> : null}
        <Button ref={doneRef} variant="primary" data-testid="phone-sheet-done" onClick={() => onOpenChange(false)}>{PHONE_ENTRY.done}</Button>
      </DialogFooter>
    </Dialog>
  );
}
