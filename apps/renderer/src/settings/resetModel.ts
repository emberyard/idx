import { SETTINGS_RESET } from '#config';
import { DEFAULT_PREFS } from '../theme/prefs';

/** One line of the confirm: a setting that differs from its default, what it is now and what it goes back to. */
export interface ResetChange { label: string; from: string; to: string; keys: readonly string[]; alsoRestore: readonly string[] }

/** The pseudo keys of `SETTINGS_RESET` next to the preference keys: the colour scheme and the muted shortcut hints. */
export type ResetValues = Readonly<Record<string, unknown>> & { theme: string; mutedShortcuts: readonly string[] };
export const DEFAULT_RESET_VALUES: ResetValues = { ...DEFAULT_PREFS, theme: 'system', mutedShortcuts: [] };

const differs = (a: unknown, b: unknown): boolean => JSON.stringify(a) !== JSON.stringify(b);

/** Whether this Settings section has a Reset at all (the others say why in `SETTINGS_RESET.excluded.sections`). */
export const hasReset = (section: string): boolean => Object.hasOwn(SETTINGS_RESET.sections, section);

/** What a section Reset would change: only the entries whose current value differs from the default. Pure. */
export function pendingResets(section: string, current: ResetValues): ResetChange[] {
  const entries = Object.hasOwn(SETTINGS_RESET.sections, section) ? SETTINGS_RESET.sections[section]! : [];
  return entries
    .filter((e) => e.keys.some((k) => differs(current[k], DEFAULT_RESET_VALUES[k])))
    .map((e) => ({ label: e.label, from: e.show(current), to: e.show(DEFAULT_RESET_VALUES), keys: e.keys, alsoRestore: e.alsoRestore ?? [] }));
}
