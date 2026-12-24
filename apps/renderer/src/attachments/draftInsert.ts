import { COMPOSER } from '#config';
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
