import { FOLDER_DROP } from '#config';
import { create } from 'zustand';

/** ticket 390: reading what a Finder drag carries, and the one flag every drop surface shares while a drag is over the window. */

export interface DroppedEntry { file: File; path: string; isDirectory: boolean }

export const dragHasFiles = (dt: DataTransfer | null | undefined): boolean => !!dt && Array.from(dt.types ?? []).includes('Files');

/**
 * While a drag is over the window the browser hides names and kinds, but a folder's item has an empty MIME type (a PNG says
 * image/png). So "could be a folder" = some file item with no type (or no items to look at). Only used for the highlight; the
 * drop itself reads the real kind (`readDrop`).
 */
export function dragMayBeFolder(dt: DataTransfer | null | undefined): boolean {
  if (!dt) return false;
  const items = Array.from(dt.items ?? []).filter((i) => i.kind === 'file');
  return items.length === 0 || items.some((i) => i.type === '');
}

/** Inside the drop event only: the files with their disk path and whether Finder gave a folder (`webkitGetAsEntry`). */
export function readDrop(dt: DataTransfer, pathForFile: (f: File) => string): DroppedEntry[] {
  const out: DroppedEntry[] = [];
  const items = Array.from(dt.items ?? []).filter((i) => i.kind === 'file');
  if (items.length > 0) {
    for (const item of items) {
      const file = item.getAsFile();
      if (!file) continue;
      const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
      out.push({ file, path: pathForFile(file), isDirectory: entry?.isDirectory === true });
    }
    return out;
  }
  for (const file of Array.from(dt.files ?? [])) out.push({ file, path: pathForFile(file), isDirectory: false });
  return out;
}

export const foldersOf = (d: readonly DroppedEntry[]): string[] => d.filter((e) => e.isDirectory && e.path !== '').map((e) => e.path);
export const filesOf = (d: readonly DroppedEntry[]): DroppedEntry[] => d.filter((e) => !e.isDirectory);

/** The surface that owns a drop (the message box, a terminal, the chat column), or null. */
export function dropOwner(target: EventTarget | null): string | null {
  const el = target instanceof Element ? target.closest(`[${FOLDER_DROP.ownerAttr}]`) : null;
  return el?.getAttribute(FOLDER_DROP.ownerAttr) ?? null;
}

/** True while a Finder drag that may be a folder is over this window: the one highlight, and the chat column's own steps aside. */
export const useWindowDrag = create<{ folderish: boolean }>(() => ({ folderish: false }));
