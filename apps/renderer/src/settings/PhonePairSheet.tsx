import { CircleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PHONE_ENTRY, PHONE_REMOTE, UNITS } from '#config';
import { plainPhoneName } from '@idx/protocol/config-phone-find';
import type { PhonePairing, PhoneRemoteStatus } from '@idx/protocol/schemas';
import { errorMessage } from '../lib/useAsync';
import { useActions, useClient } from '../store/context';
import { Button, Dialog, DialogFooter } from '../ui';
import { PairingQr } from './PhoneSettings';

const C = PHONE_REMOTE.copy;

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
  const [now, setNow] = useState(() => Date.now());

  const show = async (st: PhoneRemoteStatus) => {
    const via = pairViaOf(st);
    if (!via) return;
    setBusy(true);
    try { setPairing(await client.call('phone.startPairing', { via })); setProblem(null); } catch (e) { setProblem(errorMessage(e)); }
    setBusy(false);
  };

  useEffect(() => {
    if (!open) { setPairing(null); setProblem(null); return undefined; }
    let live = true;
    void client.call('phone.status', {}).then((st) => {
      if (!live) return;
      setS(st);
      // No phone yet: the QR at once. With one paired, "Pair another" makes it.
      if (st.enabled && st.devices.length === 0) void show(st);
    }, (e: unknown) => { if (live) setProblem(errorMessage(e)); });
    const off = client.on('phone.changed', (next) => {
      setS((prev) => {
        // A phone just paired: its code is used up.
        if (prev && next.devices.length > prev.devices.length) setPairing(null);
        return next;
      });
    });
    return () => { live = false; off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload each time the sheet opens
  }, [open, client]);
  useEffect(() => {
    if (!pairing) return undefined;
    const t = setInterval(() => setNow(Date.now()), UNITS.secondMs);
    return () => clearInterval(t);
  }, [pairing]);
  useEffect(() => { if (pairing && now > pairing.expiresAt) setPairing(null); }, [pairing, now]);

  const turnOn = async () => {
    setBusy(true);
    try {
      const st = await client.call('phone.configure', { enabled: true });
      setS(st);
      setBusy(false);
      await show(st);
    } catch (e) { setProblem(errorMessage(e)); setBusy(false); }
  };

  const via = s ? pairViaOf(s) : null;
  const state = !s ? null : !s.enabled ? PHONE_ENTRY.off : s.error ?? (via ? PHONE_ENTRY.listening : s.findOn === false ? C.pairNeedsFind : C.pairNeedsAddress);
  const minutesLeft = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / UNITS.minuteMs)) : 0;
  const names = s?.devices.map((d) => plainPhoneName(d.name)).join(', ') ?? '';

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={PHONE_ENTRY.label}>
      {/* The standard dialog body (the title's own inset), one alignment throughout; the QR keeps its space under the title. */}
      <div className="flex flex-col items-start gap-3 px-4 pt-4" data-testid="phone-pair-sheet">
        {pairing ? (
          <>
            <PairingQr matrix={pairing.qr} label={PHONE_ENTRY.label} />
            <p className="type-body" data-testid="phone-sheet-scan">{PHONE_ENTRY.scan}</p>
          </>
        ) : null}
        {s && s.devices.length > 0 ? <p className="type-body" data-testid="phone-sheet-paired">{PHONE_ENTRY.paired(names)}</p> : null}
        {state ? <p className="type-meta text-muted-foreground" role="status" data-testid="phone-sheet-state">{PHONE_ENTRY.status(state, pairing ? minutesLeft : null)}</p> : null}
        {problem ? <p className="type-meta text-danger-text" role="alert" data-testid="phone-sheet-problem"><CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{problem}</p> : null}
        {s && s.devices.length === 0 ? <p className="type-meta text-muted-foreground" data-testid="phone-sheet-get-app">{PHONE_ENTRY.getApp}</p> : null}
      </div>
      <DialogFooter>
        <Button variant="quiet" className="mr-auto" data-testid="phone-sheet-settings" onClick={() => { onOpenChange(false); actions.openSettings('phone'); }}>{PHONE_ENTRY.settings}</Button>
        {s && !s.enabled ? <Button variant="secondary" data-testid="phone-sheet-turn-on" disabled={busy} onClick={() => void turnOn()}>{PHONE_ENTRY.turnOn}</Button> : null}
        {s && s.enabled && s.devices.length > 0 && !pairing ? <Button variant="secondary" data-testid="phone-sheet-pair-another" disabled={busy || !via} onClick={() => void show(s)}>{PHONE_ENTRY.pairAnother}</Button> : null}
        <Button variant="primary" data-testid="phone-sheet-done" onClick={() => onOpenChange(false)}>{PHONE_ENTRY.done}</Button>
      </DialogFooter>
    </Dialog>
  );
}
