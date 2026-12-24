import { useSyncExternalStore } from 'react';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { labRow } from '@idx/protocol/labs';
import type { LabRow } from '@idx/protocol/schemas';
import { useLabsStore } from './labs';

/**
 * ticket 1877: the calmer main screen. It is the only screen now (the switch is gone and the sidebar's old branches still read this);
 * a test may force it Off with `setCalmForTest(false)`.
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
