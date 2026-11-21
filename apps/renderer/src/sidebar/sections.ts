import { CHAT_SECTIONS } from '#config';
import { useMemo } from 'react';
import { create } from 'zustand';
import { uid } from '../lib/uid';
import { type ChatSection, usePrefs } from '../theme/prefs';
import { toast } from '../ui/Toast';
import type { MenuEntry } from '../ui/DropdownMenu';
import { Folder, FolderInput, FolderMinus, FolderPlus } from 'lucide-react';

/**
 * ticket 1264 (part 2): the sections a person makes in the sidebar chat list. Pure edits of `prefs.chatSections` (tested without React) plus the
 * small store that says which header is being renamed. A chat sits in one section at most; leaving a section (or deleting it) puts it back in its
 * project group. Nothing is ever deleted with a section.
 */

const put = (next: ChatSection[]) => usePrefs.getState().update({ chatSections: next });
const all = (): ChatSection[] => usePrefs.getState().chatSections;

export function withSection(list: readonly ChatSection[], id: string, name: string = CHAT_SECTIONS.copy.newName): ChatSection[] {
  if (list.length >= CHAT_SECTIONS.max) return [...list];
  return [...list, { id, name: name.slice(0, CHAT_SECTIONS.nameMax), open: true, chatIds: [] }];
}
export const renamed = (list: readonly ChatSection[], id: string, name: string): ChatSection[] =>
  list.map((s) => (s.id === id ? { ...s, name: name.trim().slice(0, CHAT_SECTIONS.nameMax) || s.name } : s));
export const withoutSection = (list: readonly ChatSection[], id: string): ChatSection[] => list.filter((s) => s.id !== id);
export const folded = (list: readonly ChatSection[], id: string, open: boolean): ChatSection[] => list.map((s) => (s.id === id ? { ...s, open } : s));
/** The chat moves into `to` (null = out of every section), newest first in it; it leaves any other section. */
export function movedTo(list: readonly ChatSection[], chatId: string, to: string | null): ChatSection[] {
  return list.map((s) => {
    const rest = s.chatIds.filter((c) => c !== chatId);
    return s.id === to ? { ...s, chatIds: [chatId, ...rest] } : rest.length === s.chatIds.length ? s : { ...s, chatIds: rest };
  });
}
/** chat id -> the section it is in. */
export function sectionIndex(list: readonly ChatSection[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of list) for (const c of s.chatIds) if (!m.has(c)) m.set(c, s.id);
  return m;
}

/** Which section header shows its name field (a new section starts there). */
export const useSectionRename = create<{ id: string | null; set(id: string | null): void }>((set) => ({ id: null, set: (id) => set({ id }) }));

export const sectionOps = {
  /** A new section at the end, its name field open; the chats given move into it. Returns its id (null at the limit). */
  create(chatIds: readonly string[] = []): string | null {
    if (all().length >= CHAT_SECTIONS.max) return null;
    const id = uid('section');
    let next = withSection(all(), id);
    for (const c of chatIds) next = movedTo(next, c, id);
    put(next);
    useSectionRename.getState().set(id);
    return id;
  },
  rename: (id: string, name: string) => put(renamed(all(), id, name)),
  setOpen: (id: string, open: boolean) => put(folded(all(), id, open)),
  move: (chatIds: readonly string[], to: string | null) => { let next = all(); for (const c of chatIds) next = movedTo(next, c, to); put(next); },
  /** Its chats go back to their projects; one notice with Undo. */
  remove(id: string) {
    const before = all();
    const gone = before.find((s) => s.id === id);
    if (!gone) return;
    put(withoutSection(before, id));
    toast({ title: CHAT_SECTIONS.copy.deleted(gone.name), action: { label: CHAT_SECTIONS.copy.undo, onClick: () => put(before) } });
  },
};

const NONE: ReadonlyMap<string, string> = new Map();
/** chat id -> section id, for the lists that leave sectioned chats out. Same map while the sections do not change. */
export function useSectionIndex(): ReadonlyMap<string, string> {
  const list = usePrefs((p) => p.chatSections);
  return useMemo(() => (list.length === 0 ? NONE : sectionIndex(list)), [list]);
}

/** The "Move to section" row of a chat's menu (sidebar rows and All chats): every section (the current one ticked), Take out, and New section. */
export function sectionMenuEntry(chatIds: readonly string[], onDone?: () => void): Extract<MenuEntry, { kind: 'item' }> {
  const list = all();
  const at = new Set(chatIds.map((c) => sectionIndex(list).get(c)).filter(Boolean));
  const C = CHAT_SECTIONS.copy;
  const go = (to: string | null) => { sectionOps.move(chatIds, to); onDone?.(); };
  return {
    kind: 'item', id: 'move-to-section', label: C.moveTo, icon: FolderInput, onSelect: () => undefined,
    submenu: [
      ...list.map((s): MenuEntry => ({ kind: 'item', id: `section-${s.id}`, label: s.name, icon: Folder, checked: at.size === 1 && at.has(s.id), onSelect: () => go(s.id) })),
      ...(at.size > 0 ? [{ kind: 'item', id: 'section-out', label: C.remove, icon: FolderMinus, onSelect: () => go(null) } satisfies MenuEntry] : []),
      ...(list.length > 0 ? [{ kind: 'separator', id: 'section-sep' } satisfies MenuEntry] : []),
      { kind: 'item', id: 'section-new', label: `${C.newSection}…`, icon: FolderPlus, disabled: list.length >= CHAT_SECTIONS.max, onSelect: () => { sectionOps.create(chatIds); onDone?.(); } },
    ],
  };
}
