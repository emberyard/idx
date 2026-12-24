import { useSyncExternalStore } from 'react';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import { labRow } from '@idx/protocol/labs';
import { useIdx } from '../store/context';
import { useLabsStore } from '../store/labs';
import { focusedProjectId } from '../store/selectors';

/** ticket 1903: is the work column on (Labs ▸ Work column)? It ships On, so it reads On until the host says Off. Unit tests of the old column run with it Off (test/setup.ts). */
let forced: boolean | null = null;
const listeners = new Set<() => void>();
export function setWorkColumnForTest(on: boolean | null): void { forced = on; for (const l of listeners) l(); }

export const isWorkColumn = (): boolean => {
  if (forced !== null) return forced;
  const row = labRow(useLabsStore.getState().snapshot, WORK_COLUMN.labId);
  return row ? !row.retired && row.state !== 'off' : true;
};
const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb);
  const off = useLabsStore.subscribe(cb);
  return () => { listeners.delete(cb); off(); };
};
export const useWorkColumn = (): boolean => useSyncExternalStore(subscribe, isWorkColumn, isWorkColumn);
/** True where the work column's Needs you group is on screen (every window but a project's own), so a waiting row further down does not say it again. */
export function useSaidAbove(): boolean {
  const on = useWorkColumn();
  const own = useIdx((s) => focusedProjectId(s) !== null);
  return on && !own;
}
