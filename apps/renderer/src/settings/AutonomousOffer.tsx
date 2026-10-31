import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { useEffect, useRef } from 'react';
import { useClient } from '../store/context';
import { setGlobalTrust } from '../store/modes';
import { useSafetyState } from '../store/safetyPrefs';
import { setLab } from '../store/labs';
import { usePrefs } from '../theme/prefs';
import { toast, useToasts } from '../ui';

const C = AWAY_ANSWER.copy;
/** Longest a timer may run: the offer stays until it is answered. */
const OFFER_MS = 2_147_483_000;

/**
 * ticket 742: the one-time "Start new chats in Autonomous?" offer for an install that already existed. It shows as a toast that stays until
 * answered (no timeout), so it sits where toasts sit and never covers a control. Nothing changes until Yes; Not now leaves every setting
 * as it is and the offer does not return (Settings > Trust & permissions has the same choice). Yes = Autonomous for new chats
 * everywhere (Bypass + the held list) and Labs > Answer for me when away On. Closing the toast with its X leaves it unanswered: it returns next launch.
 */
export function AutonomousOffer() {
  const client = useClient();
  const safety = useSafetyState((s) => s.state);
  const alwaysBypass = usePrefs((p) => p.alwaysBypass);
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current || safety !== 'ready' || alwaysBypass) return;
    let live = true;
    void client.call('settings.get', {}).then((s) => {
      if (!live || shown.current || s.autonomousOffer !== undefined) return;
      shown.current = true;
      const id: { current: string } = { current: '' };
      const close = (): void => { if (id.current) useToasts.getState().dismiss(id.current); };
      const fail = (e: unknown): void => { toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }); };
      id.current = toast({
        title: C.offerTitle, description: C.offerBody, tone: 'neutral', durationMs: OFFER_MS,
        action: {
          label: C.offerYes,
          onClick: () => {
            close();
            void client.call('settings.set', { autonomousStart: true, autonomousOffer: 'yes' }).then(async () => { setGlobalTrust('full'); await setLab({ id: AWAY_ANSWER.labId, state: 'on' }); }, fail);
          },
        },
        secondaryAction: { label: C.offerNo, onClick: () => { close(); void client.call('settings.set', { autonomousOffer: 'later' }).then(() => undefined, fail); } },
      });
    }, () => { /* stays hidden */ });
    return () => { live = false; };
  }, [client, safety, alwaysBypass]);
  return null;
}
