import { UPDATE_READY } from '#config';
import { useSyncExternalStore } from 'react';

/**
 * Ticket 1735: whether the sidebar "Update ready" card is on screen. It opens by itself only when nothing is running, stays once open,
 * folds away with Later (that build is remembered in local prefs and never opens it by itself again), and the footer icon brings it back.
 * A newer build is a new decision. Nothing here restarts, installs or cancels "When they finish".
 */
interface S { /** the build the card is open for. */ openFor: string | null; putOff: string | null }

const read = (): string | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(UPDATE_READY.putOffKey); } catch { return null; }
};
const write = (v: string): void => { try { localStorage.setItem(UPDATE_READY.putOffKey, v); } catch { /* memory only for this run */ } };

let state: S = { openFor: null, putOff: read() };
const subs = new Set<() => void>();
function set(patch: Partial<S>): void { state = { ...state, ...patch }; for (const fn of subs) fn(); }
const subscribe = (fn: () => void): (() => void) => { subs.add(fn); return () => { subs.delete(fn); }; };
export const readyCardState = (): S => state;
export const useReadyCard = (): S => useSyncExternalStore(subscribe, readyCardState, readyCardState);

/** Opens by itself for this build: only when it was not put off. */
export function autoOpenCard(version: string): void { if (state.putOff !== version && state.openFor !== version) set({ openFor: version }); }
/** The footer icon: show the card again, even for a build that was put off. */
export function showCard(version: string): void { set({ openFor: version }); }
/** Later: fold the card away and remember this build. */
export function putOffCard(version: string): void { write(version); set({ openFor: null, putOff: version }); }
/** Tests start clean (and with nothing remembered). */
export function resetReadyCard(): void { try { localStorage.removeItem(UPDATE_READY.putOffKey); } catch { /* none */ } state = { openFor: null, putOff: null }; for (const fn of subs) fn(); }
