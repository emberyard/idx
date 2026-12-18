import { create } from 'zustand';

export interface LaunchNote { id: string; text: string; action?: { label: string; onClick: () => void } }

/**
 * ticket 1806: what the app did at launch (empty chats archived, new things switched on) is one quiet line inside Home, never a toast floating
 * over the page. Notes wait here until Home shows them; the person's dismiss removes one.
 */
export const useLaunchNotes = create<{ notes: readonly LaunchNote[] }>(() => ({ notes: [] }));

export function addLaunchNote(note: LaunchNote): void {
  useLaunchNotes.setState((s) => (s.notes.some((n) => n.id === note.id) ? s : { notes: [...s.notes, note] }));
}
export function dismissLaunchNote(id: string): void {
  useLaunchNotes.setState((s) => ({ notes: s.notes.filter((n) => n.id !== id) }));
}
