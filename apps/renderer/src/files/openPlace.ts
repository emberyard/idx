import { OPEN_PLACE, type OpenKind, type OpenTab } from '#config';
import { usePrefs } from '../theme/prefs';

/**
 * ticket 523 / ticket 526: where a thing opens. One answer per kind: the kind's home tab, or the tab the person pinned (only a tab
 * OPEN_PLACE allows for that kind counts). Pure; the openers call it with the pins they read.
 */
export function openPlace(kind: OpenKind, pins: Partial<Record<OpenKind, OpenTab>> = {}): OpenTab {
  const pinned = pins[kind];
  return pinned && (OPEN_PLACE.allowed[kind] as readonly OpenTab[]).includes(pinned) ? pinned : OPEN_PLACE.home[kind];
}

/** The same, reading the person's pins from the settings (for code outside React). */
export const openPlaceNow = (kind: OpenKind): OpenTab => openPlace(kind, usePrefs.getState().openPins);
