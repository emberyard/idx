import { COMPOSER } from '#config';
import { composeMessage } from '../composer/paste';
import { ATTACH_MOVE } from '@idx/protocol/config-move-attachment';
import { draftMemory, type SavedAttachment } from '../store/restoreMemory';
import type { IdxStore } from '../store/store';

/**
 * ticket 1764: puts files in a chat's message box (its unsent draft) as attachment chips. It only ever fills the draft: nothing is sent.
 * The draft is written at once (a chat that is not in front picks it up when it opens); a box that is on screen for that key is told
 * through one window event and adds the same chips live. Chips already there (same path) are not added twice, and the box keeps its
 * own limit.
 */
export type DraftAttachment = Extract<SavedAttachment, { kind: 'image' | 'file' | 'dir' }>;

export interface DraftInsertResult { added: number; skipped: 'already' | 'full' | null }

export function addToDraft(key: string, items: readonly DraftAttachment[]): DraftInsertResult {
  const saved = draftMemory.get(key) ?? { text: '', attachments: [] };
  const have = new Set(saved.attachments.flatMap((a) => (a.kind === 'text' ? [] : [a.path])));
  const fresh = items.filter((a, i) => !have.has(a.path) && items.findIndex((b) => b.path === a.path) === i);
  const room = Math.max(0, COMPOSER.maxAttachments - saved.attachments.length);
  const take = fresh.slice(0, room);
  if (take.length === 0) return { added: 0, skipped: fresh.length > 0 ? 'full' : 'already' };
  draftMemory.set(key, { text: saved.text, attachments: [...saved.attachments, ...take] }, true);
  window.dispatchEvent(new CustomEvent(ATTACH_MOVE.draftEvent, { detail: { key, attachments: take } }));
  return { added: take.length, skipped: null };
}

/** ticket 1962: the words with what a box already holds, as a mention is added. */
export const withWords = (now: string, words: string): string => `${now}${now && !/\s$/.test(now) ? ' ' : ''}${words} `;

/** ticket 1962: puts words at the end of a chat's unsent draft, on screen or not. Nothing is sent. */
export function addTextToDraft(store: IdxStore, key: string, text: string): void {
  const saved = draftMemory.get(key) ?? { text: '', attachments: [] };
  draftMemory.set(key, { text: withWords(saved.text, text), attachments: saved.attachments }, true);
  // A box that went away keeps its draft in the store too, and that copy wins when it opens again.
  const parked = store.getState().composerDrafts[key];
  if (parked !== undefined) store.setState((s) => ({ composerDrafts: { ...s.composerDrafts, [key]: withWords(parked, text) } }));
  window.dispatchEvent(new CustomEvent(ATTACH_MOVE.draftEvent, { detail: { key, attachments: [], text } }));
}

export const HAND_BACK_EVENT = 'idx:draft-hand-back';
/** ticket 1969: a sent message going back to its chat's box. `taken` is set by the box that shows that chat. */
export interface HandBack { key: string; text: string; pasted: string[]; attachments: DraftAttachment[]; /** After what is typed (a blank line between); else before it, unless already there. */ after: boolean; taken?: boolean; full?: boolean }

export function mergeWords(now: string, words: string, after?: boolean): string {
  if (!words.trim()) return now;
  if (!now.trim()) return words;
  if (after) return `${now.replace(/\s+$/, '')}\n\n${words}`;
  return now.includes(words) ? now : `${words}\n${now}`;
}

/** ticket 1969: words for a box that is not on screen are written to its saved draft at once (they used to live in memory only). */
export function parkWords(store: IdxStore, key: string, words: string, after?: boolean): void {
  const saved = draftMemory.get(key);
  const text = mergeWords(store.getState().composerDrafts[key] ?? saved?.text ?? '', words, after);
  draftMemory.set(key, { text, attachments: saved?.attachments ?? [] }, true);
  store.setState((s) => ({ composerDrafts: { ...s.composerDrafts, [key]: text } }));
}

/** Whether a box holding `current` can take all of these files and long pastes too. */
export function hasRoom(current: readonly SavedAttachment[], files: readonly DraftAttachment[], pasted = 0): boolean {
  const have = new Set(current.flatMap((a) => (a.kind === 'text' ? [] : [a.path])));
  const more = new Set(files.flatMap((f) => (have.has(f.path) ? [] : [f.path]))).size + pasted;
  return more === 0 || current.length + more <= COMPOSER.maxAttachments;
}

/** ticket 1969: text and files go back to the same chat together, and are saved before the caller drops its bubble. Nothing is sent.
 * False = the box has no room for every file: nothing was put there, so the caller keeps its bubble. */
export function handBack(store: IdxStore, back: Omit<HandBack, 'taken' | 'full'>): boolean {
  const detail: HandBack = { ...back };
  window.dispatchEvent(new CustomEvent(HAND_BACK_EVENT, { detail }));
  if (detail.taken) return detail.full !== true;
  if (!hasRoom(draftMemory.get(back.key)?.attachments ?? [], back.attachments)) return false;
  parkWords(store, back.key, back.pasted.length > 0 ? composeMessage(back.text, back.pasted.map((t) => ({ text: t }))) : back.text, back.after);
  if (back.attachments.length > 0) addToDraft(back.key, back.attachments);
  return true;
}
