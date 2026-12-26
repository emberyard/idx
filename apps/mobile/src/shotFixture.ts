import { create } from 'zustand';

/** Pictures only: the request card opens with its "Always allow?" step up, or the Inbox with the second step of this chat's medium request. Nothing in the real app ever sets this, and no screen takes it as a prop. */
export const useShotSheet = create<{ always: boolean; confirm: string | null }>(() => ({ always: false, confirm: null }));

/** Pictures only: the message box takes focus so the picture shows the keyboard up (IDX-1256). */
export const useShotFocus = create<{ focus: boolean }>(() => ({ focus: false }));

/** Pictures only: the chat opens with its "This chat" sheet up, or New chat with a picker. */
export const useShotMenu = create<{ page: 'root' | 'model' | 'mode' | 'limits' | null; newPicker: 'project' | 'account' | 'model' | 'mode' | null; /** The model sheet's agent, typed search and place. */ models?: { view?: string; query?: string; place?: string } | null }>(() => ({ page: null, newPicker: null }));

/** Pictures only (IDX-1356): the pairing screen shows the find code screen for this Mac and number. */
export const useShotFind = create<{ finding: { mac: string; code: string } | null; /** The "looking" picture: as after a few seconds with none found. */ waited?: boolean }>(() => ({ finding: null }));

/** Pictures only (ticket 1904): Changes opens with these lines of its first file picked. */
export const useShotPicked = create<{ picked: { from: number; to: number } | null }>(() => ({ picked: null }));
