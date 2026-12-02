import { useEffect, useRef } from 'react';
import { SIGNALS } from '#config';
import { useFirstRunPending } from '../setup/FirstRunSetup';
import { useActions, useClient, useIdx } from '../store/context';
import { toast } from '../ui';

const C = SIGNALS.copy;

/**
 * Ticket 1583: the one quiet line about the anonymous usage counts, shown once (a toast: no dialog, no click needed). A new install sees it
 * after the first-run card closes; an existing install sees it once after updating. The host setting `usageSignalsNoticeSeen` remembers it
 * (written when the line is shown, so a window that is closed at once still counts as seen). Not shown while the counts are switched off.
 */
export function SignalsNotice() {
  const actions = useActions();
  const client = useClient();
  const boot = useIdx((s) => s.boot.status);
  const pending = useFirstRunPending();
  const done = useRef(false);
  useEffect(() => {
    if (boot !== 'ready' || pending || done.current) return;
    done.current = true;
    void client.call('settings.get', {}).then((s) => {
      if (s.usageSignalsNoticeSeen === true || s.usageSignals === false) return;
      void client.call('settings.set', { usageSignalsNoticeSeen: true }).catch(() => undefined);
      toast({ title: C.noticeTitle, description: C.noticeBody, action: { label: C.noticeAction, onClick: () => actions.openSettings('data') } });
    }, () => undefined);
  }, [actions, client, boot, pending]);
  return null;
}
