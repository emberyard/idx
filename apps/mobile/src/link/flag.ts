import * as SecureStore from 'expo-secure-store';
import { secureStoreOptions } from '../secure';

/** Local switch. Missing means off. The Mac's own Use anywhere switch is what turns the relay on there. */
export const USE_ANYWHERE_KEY = 'idx.link.useAnywhere';

let cache: boolean | null = null;
/** A write or a shot prime bumps this so a Keychain read that started earlier cannot turn the switch back off. */
let generation = 0;
const listeners = new Set<() => void>();

export function useAnywhereCached(): boolean {
  return cache === true;
}

/** Sets the in-memory switch before the Keychain write finishes. The shots fixture uses this so the pair screen is already on. */
export function primeUseAnywhere(on: boolean): void {
  generation += 1;
  cache = on;
  for (const fn of listeners) fn();
}

export function subscribeUseAnywhere(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export async function loadUseAnywhere(): Promise<boolean> {
  const gen = generation;
  try {
    const raw = await SecureStore.getItemAsync(USE_ANYWHERE_KEY, secureStoreOptions());
    if (gen !== generation) return cache === true;
    cache = raw === 'on';
  } catch {
    if (gen !== generation) return cache === true;
    cache = false;
  }
  for (const fn of listeners) fn();
  return cache === true;
}

export async function setUseAnywhere(on: boolean): Promise<void> {
  generation += 1;
  cache = on;
  if (on) await SecureStore.setItemAsync(USE_ANYWHERE_KEY, 'on', secureStoreOptions());
  else await SecureStore.deleteItemAsync(USE_ANYWHERE_KEY, secureStoreOptions());
  for (const fn of listeners) fn();
}
