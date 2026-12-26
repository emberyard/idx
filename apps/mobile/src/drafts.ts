import { useCallback, useEffect } from 'react';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { keptStorage, openStoreOf } from './phoneStore';

/**
 * Ticket 1899: text typed and not sent, per chat id, and `PHONE_CONNECTION.drafts.newChatKey` for New chat. Saved a moment after the last
 * key, at once when the box is left, emptied or the app goes to the background; read back when the app starts.
 */
const D = PHONE_CONNECTION.drafts;
const FILE = 'drafts';
/** Oldest first (a changed draft moves to the end), so the cap drops the one not touched for longest. */
const useDraftStore = create<{ drafts: Readonly<Record<string, string>> }>(() => ({ drafts: {} }));

let timer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;

export function flushDrafts(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!dirty || openStoreOf() === null) return;
  const all = useDraftStore.getState().drafts;
  try {
    if (Object.keys(all).length === 0) keptStorage.removeItem(FILE);
    else keptStorage.setItem(FILE, JSON.stringify(all));
    dirty = false;
  } catch { /* no room now: the next key tries again, the text is still in memory */ }
}

/** Reads the drafts of the open store. */
export function openDrafts(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  dirty = false;
  let saved: Record<string, string> = {};
  try {
    const raw = JSON.parse(keptStorage.getItem(FILE) ?? 'null') as unknown;
    if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) saved = Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''));
  } catch { /* a damaged file reads as no drafts */ }
  useDraftStore.setState({ drafts: saved });
}

/** Forgets the drafts in memory (the phone was unpaired; the file goes with the store's folder). */
export function closeDrafts(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  dirty = false;
  useDraftStore.setState({ drafts: {} });
}

export const draftOf = (key: string): string => useDraftStore.getState().drafts[key] ?? '';

/** Typed into a request (chat/Approval.tsx, chat/AnswerSheet.tsx), not into a message box. */
const sideText = (key: string): boolean => key.startsWith('answer:') || key.startsWith('note:');

export function setDraft(key: string, text: string): void {
  if (text === draftOf(key)) return;
  useDraftStore.setState((s) => {
    const { [key]: _old, ...rest } = s.drafts;
    const next = text === '' ? rest : { ...rest, [key]: text };
    const keys = Object.keys(next);
    // Over the cap, an old answer or Deny note goes before any message: many of them are long answered.
    const over = keys.length > D.max ? [...keys.filter((k) => k !== key && sideText(k)), ...keys.filter((k) => k !== key && !sideText(k))].slice(0, keys.length - D.max) : [];
    return { drafts: over.length ? Object.fromEntries(Object.entries(next).filter(([k]) => !over.includes(k))) : next };
  });
  dirty = true;
  // Emptied = sent or cleared by the person: saved now, so a restart never brings a sent message back into the box.
  if (text === '') { flushDrafts(); return; }
  if (timer) clearTimeout(timer);
  timer = setTimeout(flushDrafts, D.saveMs);
}

/** Text put into the message box after what is there. */
export function addToDraft(id: string, text: string): void {
  const cur = draftOf(id);
  setDraft(id, cur.trim() ? `${cur.trimEnd()}\n${text}` : text);
}

/** Like `useState('')` for a message box, except that the text is still there after Back or a restart. `setText` also takes a function. */
export function useDraft(key: string): [text: string, setText: (next: string | ((cur: string) => string)) => void] {
  const text = useDraftStore((s) => s.drafts[key] ?? '');
  const setText = useCallback((next: string | ((cur: string) => string)) => { setDraft(key, typeof next === 'function' ? next(draftOf(key)) : next); }, [key]);
  useEffect(() => flushDrafts, [key]);
  return [text, setText];
}
/** Whether a draft holds words: a page that only needs that is not drawn again on every letter. */
export const useHasDraft = (key: string): boolean => useDraftStore((s) => !!s.drafts[key]?.trim());
/** The drafts whose key starts so: what is drawn from them is not drawn again for a letter typed anywhere else. */
export const useDraftsUnder = (prefix: string): Readonly<Record<string, string>> =>
  useDraftStore(useShallow((s) => Object.fromEntries(Object.entries(s.drafts).filter(([k]) => k.startsWith(prefix)))));
