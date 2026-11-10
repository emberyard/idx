import { settingsOf, type SettingsEntryId } from '#config';

/** How many settings a page keeps in its Advanced fold (from the homes: the fold says "n settings"). Actions are not counted. */
export const advancedCount = (entry: SettingsEntryId): number =>
  settingsOf(entry).filter(({ key, home }) => home.advanced && !key.startsWith('action:')).length;
