import { useEffect, useSyncExternalStore } from 'react';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { labRow } from '@idx/protocol/labs';
import type { LabRow } from '@idx/protocol/schemas';
import { usePrefs } from '../theme/prefs';
import { toast } from '../ui/Toast';
import { setLab, useLabsStore } from './labs';

/**
 * ticket 1877: is the calmer main screen on (Labs ▸ Calmer screen)? It ships On, so it reads On until the host says Off.
 * Unit tests of the old screen run with it forced Off (test/setup.ts); tests of the new one call `setCalmForTest(true)`.
 */
let forced: boolean | null = null;
const forcedListeners = new Set<() => void>();
export function setCalmForTest(on: boolean | null): void { forced = on; for (const l of forcedListeners) l(); }

const onFrom = (row: LabRow | undefined): boolean => forced ?? (row ? !row.retired && row.state !== 'off' : true);
export const isCalmScreen = (): boolean => onFrom(labRow(useLabsStore.getState().snapshot, CALM_SCREEN.labId));
const subscribe = (cb: () => void): (() => void) => {
  forcedListeners.add(cb);
  const off = useLabsStore.subscribe(cb);
  return () => { forcedListeners.delete(cb); off(); };
};
export function useCalmScreen(): boolean {
  return useSyncExternalStore(subscribe, isCalmScreen, isCalmScreen);
}

const DAY_MS = 86_400_000;
/** True while the one-click way back is offered: the screen is on and was first seen less than `wayBackDays` ago. Pure. */
export const wayBackOpen = (on: boolean, seenAt: number | null, now: number): boolean => on && seenAt !== null && now - seenAt < CALM_SCREEN.wayBackDays * DAY_MS;

/** Remembers when this Mac first showed the calmer screen. */
export function useCalmSeen(): void {
  const on = useCalmScreen();
  const seen = usePrefs((p) => p.calmSeenAt);
  useEffect(() => { if (on && seen === null) usePrefs.getState().update({ calmSeenAt: Date.now() }); }, [on, seen]);
}

export async function backToOldScreen(): Promise<void> {
  await setLab({ id: CALM_SCREEN.labId, state: 'off' });
  if (!isCalmScreen()) toast({ title: CALM_SCREEN.wayBack.done });
}
