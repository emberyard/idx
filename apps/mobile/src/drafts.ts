import { useCallback } from 'react';
import { create } from 'zustand';

/** Ticket 1899: text typed and not sent, per chat id, and `PHONE_CONNECTION.drafts.newChatKey` for New chat. */
const useDraftStore = create<{ drafts: Readonly<Record<string, string>> }>(() => ({ drafts: {} }));

export function setDraft(key: string, text: string): void {
  useDraftStore.setState((s) => {
    const { [key]: _old, ...rest } = s.drafts;
    return { drafts: text === '' ? rest : { ...rest, [key]: text } };
  });
}
export const draftOf = (key: string): string => useDraftStore.getState().drafts[key] ?? '';

/** Like `useState('')` for a message box, except that the text is still there after Back or a restart. `setText` also takes a function. */
export function useDraft(key: string): [text: string, setText: (next: string | ((cur: string) => string)) => void] {
  const text = useDraftStore((s) => s.drafts[key] ?? '');
  const setText = useCallback((next: string | ((cur: string) => string)) => { setDraft(key, typeof next === 'function' ? next(draftOf(key)) : next); }, [key]);
  return [text, setText];
}
/** Every draft by key, for the "Draft: …" line on the Inbox rows. */
export const useDrafts = (): Readonly<Record<string, string>> => useDraftStore((s) => s.drafts);
