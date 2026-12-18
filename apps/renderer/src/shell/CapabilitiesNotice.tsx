import { CAPABILITIES_PAGE, CAPABILITIES_REVISION, CAPABILITIES_SEEN_KEY } from '@idx/protocol/config-default-on';
import { useEffect } from 'react';
import { markCapabilitiesSeen } from '../settings/pages/capabilities';
import { useFirstRunPending } from '../setup/FirstRunSetup';
import { useActions, useIdx } from '../store/context';
import { useLabsStore } from '../store/labs';
import { addLaunchNote } from '../store/launchNotes';

const readSeen = (): string | null => { try { return localStorage.getItem(CAPABILITIES_SEEN_KEY); } catch { return null; } };

/** Once, after boot, when this update's list has not been opened. After the first-run card closes (ticket 1437: the card no longer lists the switches), it points at them once. */
export function CapabilitiesNotice() {
  const actions = useActions();
  const boot = useIdx((s) => s.boot.status);
  const labsLoad = useLabsStore((s) => s.load);
  const pending = useFirstRunPending();
  useEffect(() => {
    if (boot !== 'ready' || labsLoad === 'loading' || pending) return;
    if (readSeen() === CAPABILITIES_REVISION) return;
    markCapabilitiesSeen();
    addLaunchNote({
      id: 'capabilities',
      text: `${CAPABILITIES_PAGE.toastTitle}. ${CAPABILITIES_PAGE.toastBody}`,
      action: { label: CAPABILITIES_PAGE.toastAction, onClick: () => actions.openSettings('capabilities') },
    });
  }, [actions, boot, labsLoad, pending]);
  return null;
}
