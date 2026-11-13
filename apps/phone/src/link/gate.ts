import { create } from 'zustand';
import { LAB_ID, PASSKEY_LAB_ID } from './constants.ts';

/** Off unless the Mac's Labs list contains this id as `on`. Absent is off. */
export function useAnywhereFrom(features: ReadonlyArray<{ id: string; state: string }> | null | undefined): boolean {
  return features?.some((f) => f.id === LAB_ID && f.state === 'on') === true;
}

/** Off unless the Mac lists a passkey lab. The host does not, so the browser passkey step stays off. */
export function passkeyLabFrom(features: ReadonlyArray<{ id: string; state: string }> | null | undefined): boolean {
  return features?.some((f) => f.id === PASSKEY_LAB_ID && f.state === 'on') === true;
}

export const useLinkGate = create<{ on: boolean }>(() => ({ on: false }));

export function setUseAnywhere(on: boolean): void {
  useLinkGate.setState({ on });
}

export const usePasskeyLab = create<{ on: boolean }>(() => ({ on: false }));

export function setPasskeyLab(on: boolean): void {
  usePasskeyLab.setState({ on });
}
