import { STOPPED_ASK } from '#config';
import { useState } from 'react';

/**
 * ticket 1971: words typed or dictated into a side field (a note on a card, an edited prompt, an MCP form, a side question, an Inbox reply)
 * stay until they are sent or cancelled, across chat switches, page switches and restarts. Kept in local storage beside the question drafts
 * (ticket 371). Never holds a password field. Guarded: with storage missing or full, nothing is kept and nothing breaks.
 */
export const typedId = {
  why: (permissionId: string): string => `why:${permissionId}`,
  form: (permissionId: string): string => `form:${permissionId}`,
  edit: (sessionId: string, promptId: string): string => `edit:${sessionId}:${promptId}`,
  aside: (sessionId: string): string => `aside:${sessionId}`,
  reply: (sessionId: string): string => `reply:${sessionId}`,
};
const key = (id: string): string => `${STOPPED_ASK.draftKeyPrefix}typed:${id}`;
const storage = (): Storage | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

export function loadTyped<T>(id: string): T | null {
  try {
    const raw = storage()?.getItem(key(id));
    return raw ? ((JSON.parse(raw) as { v?: T }).v ?? null) : null;
  } catch { return null; }
}
export const hasTyped = (id: string): boolean => loadTyped(id) !== null;
/** `null` or an empty string forgets the entry. */
export function saveTyped(id: string, value: unknown): void {
  try {
    if (value === null || value === '') storage()?.removeItem(key(id));
    else storage()?.setItem(key(id), JSON.stringify({ v: value }));
  } catch { /* full or blocked: the words live in the field for this run */ }
}
export const clearTyped = (id: string): void => saveTyped(id, null);

/** A text field whose words are kept under `id`. Text equal to `initial` is not kept. */
export function useTypedText(id: string, initial = ''): [string, (text: string) => void] {
  const [held, setHeld] = useState(() => ({ id, text: loadTyped<string>(id) ?? initial }));
  const text = held.id === id ? held.text : loadTyped<string>(id) ?? initial;
  const set = (next: string): void => {
    saveTyped(id, next === initial ? null : next);
    setHeld({ id, text: next });
  };
  return [text, set];
}
