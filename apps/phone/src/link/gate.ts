import { create } from 'zustand';
import { LAB_ID } from './constants.ts';

/** Off unless the Mac's Labs list contains this id as `on`. Absent is off. */
export function useAnywhereFrom(features: ReadonlyArray<{ id: string; state: string }> | null | undefined): boolean {
  return features?.some((f) => f.id === LAB_ID && f.state === 'on') === true;
}

export const useLinkGate = create<{ on: boolean }>(() => ({ on: false }));

export function setUseAnywhere(on: boolean): void {
  useLinkGate.setState({ on });
}
