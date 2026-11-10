import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useClient } from '../store/context';
import { setGlobalTrust } from '../store/modes';
import { useSafetyState } from '../store/safetyPrefs';
import { usePrefs } from '../theme/prefs';
import { Button, toast } from '../ui';

const C = AWAY_ANSWER.copy;

/** ticket 742: 'unseen' = never answered, 'done' = answered (or not needed) in any window, null = not asked yet. */
const useOffer = create<{ state: 'unseen' | 'done' | null; shown: boolean; set(s: 'unseen' | 'done'): void }>((set) => ({ state: null, shown: false, set: (state) => set({ state }) }));

/** ticket 786: the offer is the home page only. Never Trust, never an empty project. */
export type OfferPlace = 'home' | 'empty-project' | 'trust';
export function showAutonomousOffer(place: OfferPlace): boolean {
  return place === 'home';
}

/**
 * ticket 742 / ticket 755: the one-time offer to start new chats in Bypass. An inline card on the home page only
 * (ticket 786), never an overlay. Nothing changes until Yes; Not now leaves every setting as it is and the card does not return.
 * Yes = Bypass for new chats everywhere (the held list stays) and Answer for me at its usual wait. Hidden once Bypass is already on.
 */
export function AutonomousOffer() {
  const client = useClient();
  const safety = useSafetyState((s) => s.state);
  const alwaysBypass = usePrefs((p) => p.alwaysBypass);
  const state = useOffer((s) => s.state);
  const [busy, setBusy] = useState(false);
  // ticket 1162: ask once. The first time the card is on screen the host records "Not now" (never Bypass); this card stays until answered,
  // and no other new chat shows it again. The choice stays in Settings ▸ Trust ▸ New chats start in.
  const mine = useRef(false);
  const shownAlready = useOffer((s) => s.shown);
  const visible = state === 'unseen' && safety === 'ready' && !alwaysBypass && (mine.current || !shownAlready);
  useEffect(() => {
    if (!visible || mine.current) return;
    mine.current = true;
    useOffer.setState({ shown: true });
    void client.call('settings.set', { autonomousOffer: 'later' }).catch(() => { mine.current = false; useOffer.setState({ shown: false }); });
  }, [visible, client]);
  useEffect(() => {
    if (state !== null || safety !== 'ready') return;
    let live = true;
    void client.call('settings.get', {}).then((s) => { if (live) useOffer.getState().set(s.autonomousOffer === undefined ? 'unseen' : 'done'); }, () => { /* stays hidden */ });
    return () => { live = false; };
  }, [client, safety, state]);
  if (!visible) return null;
  const fail = (e: unknown): void => { setBusy(false); toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }); };
  const yes = (): void => {
    setBusy(true);
    void client.call('settings.set', { autonomousStart: true, autonomousOffer: 'yes', approvalAwayMinutes: AWAY_ANSWER.defaultMinutes }).then(() => { setGlobalTrust('full'); useOffer.getState().set('done'); }, fail);
  };
  const later = (): void => {
    setBusy(true);
    void client.call('settings.set', { autonomousOffer: 'later' }).then(() => useOffer.getState().set('done'), fail);
  };
  return (
    <div data-autonomous-offer className="mx-auto my-2 flex w-full max-w-prose flex-col gap-2 rounded-lg border border-border bg-card p-3 text-xs text-foreground">
      <p className="flex items-center gap-2 text-sm font-medium"><ShieldCheck aria-hidden className="size-icon-sm shrink-0" />{C.offerTitle}</p>
      <p className="text-muted-foreground">{C.offerBody}</p>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" data-autonomous-later disabled={busy} onClick={later}>{C.offerNo}</Button>
        <Button size="sm" variant="primary" data-autonomous-yes disabled={busy} onClick={yes}>{C.offerYes}</Button>
      </div>
    </div>
  );
}

/** Test seam: forget what was learned in this window. */
export const resetAutonomousOffer = (): void => useOffer.setState({ state: null, shown: false });
