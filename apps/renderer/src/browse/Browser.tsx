import { LISTS } from '#config';
import { type KeyboardEvent, useEffect, useState } from 'react';
import type { OpenMode } from '../store/actions';
import type { VirtualListHandle } from '../ui';

/** A folder the app made for a chat ends in a long number ("google-sheets-workings-1781463663283"): shown without it, kept in the tooltip's real path. */
const FOLDER_ID = /-(\d{9,})$/;
export const readableFolder = (name: string): string => name.replace(FOLDER_ID, '');
/** The last digits of that number: what tells two folders with the same readable name apart. */
export const folderIdTail = (path: string): string | null => { const m = FOLDER_ID.exec(path.split('/').filter(Boolean).pop() ?? ''); return m ? `…${m[1]!.slice(-4)}` : null; };

export function shortPath(path: string): string {
  const parts = path.split('/').filter(Boolean);
  if (parts.length === 0) return path;
  const last = readableFolder(parts[parts.length - 1]!);
  if (parts.length <= 2) return parts.length === 2 || path.startsWith('/') ? path.slice(0, path.lastIndexOf('/') + 1) + last : last;
  return `…/${parts[parts.length - 2]}/${last}`;
}

/** Arrow keys move the highlighted row (wrapping), ↵ opens it, ⌘↵ opens it in a new window. */
export function useListKeys(ids: readonly string[], list: React.RefObject<VirtualListHandle | null>, open: (i: number, mode: OpenMode) => void) {
  // ticket 1960: the highlight is a row's id, so a re-sort never hands Enter to a different row.
  const [activeId, setActiveId] = useState<string | null>(null);
  const count = ids.length;
  const active = Math.max(0, activeId === null ? 0 : ids.indexOf(activeId));
  const setActive = (i: number) => setActiveId(ids[i] ?? null);
  const move = (i: number) => { setActive(i); list.current?.scrollToIndex(i); };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (count === 0) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); move((active + 1) % count); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move((active - 1 + count) % count); }
    else if (e.key === 'PageDown') { e.preventDefault(); move(Math.min(count - 1, active + LISTS.overscanRows)); }
    else if (e.key === 'PageUp') { e.preventDefault(); move(Math.max(0, active - LISTS.overscanRows)); }
    else if (e.key === 'Enter') { e.preventDefault(); open(active, e.metaKey ? 'newWindow' : e.altKey ? 'bringHere' : 'default'); }
  };
  return { active, setActive, onKeyDown };
}
