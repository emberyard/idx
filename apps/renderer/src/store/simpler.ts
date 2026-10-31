import { DAY_MS, SIMPLER } from '#config';
import { useEffect } from 'react';
import { usePrefs } from '../theme/prefs';
import { toast } from '../ui/Toast';
import { setLab, useSimpler } from './labs';

/*
 * ticket 737 (Labs ▸ Simpler layout): the one-click way back. For SIMPLER.wayBackDays after this Mac first ran with the switch on,
 * Settings ▸ General and ⌘K offer "Use the old layout" (the Labs switch Off); after that it is only in Settings ▸ Labs.
 */

/** True while the way back is offered: the switch is on and it was first seen less than `wayBackDays` ago. Pure. */
export const wayBackOpen = (seenAt: number | null, now: number): boolean => seenAt !== null && now - seenAt < SIMPLER.wayBackDays * DAY_MS;

/** One per window: the first time Simpler layout is on, remember when (local, once). */
export function useSimplerSeen(): void {
  const simpler = useSimpler();
  const seen = usePrefs((p) => p.simplerSeenAt);
  useEffect(() => { if (simpler && seen === null) usePrefs.getState().update({ simplerSeenAt: Date.now() }); }, [simpler, seen]);
}

/** The way back: Simpler layout Off (the host keeps the switch; every window follows at once). */
export async function backToOldLayout(): Promise<void> {
  await setLab({ id: SIMPLER.labId, state: 'off' });
  toast({ title: SIMPLER.copy.wayBackDone });
}
