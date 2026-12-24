import { create } from 'zustand';
import { go } from './store';

/**
 * ticket 1904: the one place a request is answered: the Answer sheet, opened from the Work list, from the bar in a chat and later from an alert. `setAnswerSheet` is
 * called by the sheet while it is mounted; without it the chat opens, as before.
 */
/** `say`: it was opened by "Say what to do instead", so the keyboard goes into that line. */
export const useAnswer = create<{ chatId: string | null; say: boolean }>(() => ({ chatId: null, say: false }));
let mounted = false;
export function setAnswerSheet(on: boolean): void { mounted = on; if (!on) useAnswer.setState({ chatId: null }); }
/** Whether that sheet is there (not in a part drawn on its own). */
export const hasAnswerSheet = (): boolean => mounted;
export function openAnswer(chatId: string, say = false): void {
  if (mounted) useAnswer.setState({ chatId, say }); else go({ name: 'chat', id: chatId });
}
export const closeAnswer = (): void => useAnswer.setState({ chatId: null, say: false });
