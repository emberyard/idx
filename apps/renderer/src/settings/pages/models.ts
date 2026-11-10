import { SETTINGS_NAV } from '#config';
import { toast } from '../../ui';
import type { HomeValue } from '../row';

/** The "Reset <label> · Undo" toast every reset shows (spec section 3), for a value a page owns by hand. */
export function resetToast(label: string, undo: () => void): void {
  toast({ title: SETTINGS_NAV.copy.resetDone(label), durationMs: SETTINGS_NAV.undoMs, action: { label: SETTINGS_NAV.copy.undo, onClick: undo } });
}

/** A value kept by a store the page already reads (a Zustand store, a hook), shaped like `useHomeValue` so a row component can draw it. */
export function ownModel<T>(o: { value: T; default: T; ready?: boolean; set(v: T): void; label: string; same?(a: T, b: T): boolean }): HomeValue<T> {
  const same = o.same ?? ((a: T, b: T) => JSON.stringify(a) === JSON.stringify(b));
  return {
    value: o.value, default: o.default, changed: !same(o.value, o.default), ready: o.ready ?? true, set: o.set,
    reset: (opts) => { const before = o.value; o.set(o.default); if (!opts?.quiet) resetToast(o.label, () => o.set(before)); },
  };
}

/** A number kept as null while it is the default (the stored shape of the prefs "null = default" numbers). */
export const nullableNumber = (def: number) => ({
  read: (raw: unknown): number | null => (typeof raw === 'number' ? raw : null),
  write: (v: number | null): number | null => (v === null || v === def ? null : v),
  default: null as number | null,
});

/** A number the control draws as text in a Select (a stored number, its words in the menu). */
export const numberAsText = (def: number) => ({
  read: (raw: unknown): string => String(typeof raw === 'number' ? raw : def),
  write: (v: string): number => Number(v),
  default: String(def),
});
