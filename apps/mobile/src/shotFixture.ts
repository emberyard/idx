import { create } from 'zustand';

/**
 * Pictures only: a scene of the shots build can ask the decision card to open its sheet (and hold the button part-way) so a still
 * frame shows it. Nothing in the real app ever sets this, and no screen takes it as a prop.
 */
export const useShotSheet = create<{ sheet: { open: 'medium' | 'serious'; hold?: number } | null }>(() => ({ sheet: null }));

/** Pictures only: the message box takes focus so the picture shows the keyboard up (IDX-1256). */
export const useShotFocus = create<{ focus: boolean }>(() => ({ focus: false }));

/** Pictures only: the chat opens with its model and mode sheet up (the menu sheet picture). */
export const useShotMenu = create<{ modeSheet: boolean; page: 'root' | 'model' | 'mode' | null; newPicker: 'project' | 'agent' | 'model' | 'mode' | null }>(() => ({ modeSheet: false, page: null, newPicker: null }));

/** Pictures only (IDX-1356): the pairing screen shows the find code screen for this Mac and number. */
export const useShotFind = create<{ finding: { mac: string; code: string } | null; /** The "looking" picture: as after a few seconds with none found. */ waited?: boolean }>(() => ({ finding: null }));

/** Pictures only (ticket 1904): Changes opens with these lines of its first file picked. */
export const useShotPicked = create<{ picked: { from: number; to: number } | null }>(() => ({ picked: null }));
