import { Directory, File, Paths } from 'expo-file-system';
import type { OutboxStorage } from '@idx/phone-core';

/**
 * Ticket 1899: what the person typed, and the saved copy of their chats, on this phone. One folder per paired Mac in the app's Documents
 * (iOS clears the cache folder when space runs low, never this one), deleted as a whole when the phone is unpaired. No tokens: those
 * live in the Keychain only. Every write goes to a second file first and is then moved into place, so a cut write never damages the
 * copy that was there.
 */
const ROOT = 'idx-phone';
const TMP = '.tmp';

/** iOS refuses a name over 255 bytes; this leaves room for the endings. */
const NAME_MAX = 200;
const hashOf = (text: string, seed: number): string => {
  let h = seed;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
};

/**
 * Names are case-insensitive on iOS, and `-` would otherwise collide with `.`. Every other character is hex. A name too long for the disk is cut
 * and ends in a mark of the whole text (`~` is in no short name, so the two never meet).
 */
export const fileSafe = (text: string): string => {
  const safe = [...text].map((ch) => (/[a-z0-9]/.test(ch) ? ch : `_${ch.charCodeAt(0).toString(16)}`)).join('');
  return safe.length <= NAME_MAX ? safe : `${safe.slice(0, NAME_MAX / 2)}~${hashOf(text, 0x811c9dc5)}${hashOf(text, 0x01000193)}`;
};

const folderOf = (origin: string): Directory => new Directory(Paths.document, ROOT, fileSafe(origin));

let open: { origin: string; folder: Directory } | null = null;

/** The folder of this Mac is the one in use from now on. */
export function openPhoneStore(origin: string): void {
  const folder = folderOf(origin);
  try { folder.create({ intermediates: true, idempotent: true }); } catch { /* writes say so when they fail */ }
  open = { origin, folder };
}

/** The Mac whose folder is open, or null. */
export const openStoreOf = (): string | null => open?.origin ?? null;

/** Which Mac a folder is of, written when its pairing is dropped to pair again. */
const MAC = 'mac.json';

/** Ticket 1970: notes on the open folder which Mac it is, by the ids its pairing carries. */
export function markPhoneStore(ids: readonly string[]): void {
  if (!open || ids.length === 0) return;
  try { writeKept(MAC, JSON.stringify(ids)); } catch { /* the same address still finds it */ }
}

/** The same Mac paired again at another address: the folder kept for it, with what was typed and not sent, comes with it. */
export function adoptPhoneStore(origin: string, ids: readonly string[]): void {
  try {
    const root = new Directory(Paths.document, ROOT);
    if (ids.length === 0 || folderOf(origin).exists || !root.exists) return;
    for (const d of root.list()) {
      if (!(d instanceof Directory)) continue;
      const mark = new File(d, MAC);
      if (!mark.exists) continue;
      const was = JSON.parse(mark.textSync()) as unknown;
      if (Array.isArray(was) && was.some((x) => ids.includes(x as string))) { d.rename(fileSafe(origin)); return; }
    }
  } catch { /* nothing adopted: the old folder stays as it is */ }
}

/** Nothing is written after this: a late save must not bring a deleted folder back. */
export function closePhoneStore(): void { open = null; }

/** Deletes everything kept for this Mac. With no Mac left, everything kept for any. */
export function deletePhoneStore(origin: string, all: boolean): void {
  if (open && (all || open.origin === origin)) open = null;
  try {
    const d = all ? new Directory(Paths.document, ROOT) : folderOf(origin);
    if (d.exists) d.delete();
  } catch { /* already gone */ }
}

function inFolder(folder: Directory, name: string): File {
  const parts = name.split('/');
  return new File(folder, ...parts);
}

/** Reads one file of the open folder. A missing or unreadable one reads as nothing. */
export function readKept(name: string): string | null {
  if (!open) return null;
  for (const n of [name, `${name}${TMP}`]) {
    try {
      const f = inFolder(open.folder, n);
      if (!f.exists) continue;
      const text = f.textSync();
      return text === '' ? null : text;
    } catch { /* the second copy, or nothing */ }
  }
  return null;
}

/** Writes one file of the open folder at once; `null` deletes it. Throws when it could not be written. */
export function writeKept(name: string, text: string | null): void {
  if (!open) throw new Error('store closed');
  const tmp = inFolder(open.folder, `${name}${TMP}`);
  const file = inFolder(open.folder, name);
  if (text === null) {
    if (tmp.exists) tmp.delete();
    if (file.exists) file.delete();
    return;
  }
  tmp.create({ intermediates: true, overwrite: true });
  tmp.writeSync(text);
  tmp.moveSync(file, { overwrite: true });
}

/** The same as `writeKept` for a file that is not text (a voice note's sound). */
export function writeKeptBytes(name: string, bytes: Uint8Array): void {
  if (!open) throw new Error('store closed');
  const tmp = inFolder(open.folder, `${name}${TMP}`);
  tmp.create({ intermediates: true, overwrite: true });
  tmp.writeSync(bytes);
  tmp.moveSync(inFolder(open.folder, name), { overwrite: true });
}

export function readKeptBytes(name: string): Uint8Array | null {
  if (!open) return null;
  try {
    const f = inFolder(open.folder, name);
    return f.exists ? f.bytesSync() : null;
  } catch {
    return null;
  }
}

/** Files directly inside a folder of the store, newest first. */
export function listKept(folder: string): Array<{ name: string; at: number }> {
  if (!open) return [];
  try {
    const d = new Directory(open.folder, folder);
    if (!d.exists) return [];
    return d.list().flatMap((f) => (f instanceof File ? [{ name: f.name, at: f.lastModified ?? 0 }] : [])).sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

/** Copies a file into the store under `name`. Throws when it could not. */
export function keepFile(uri: string, name: string): void {
  if (!open) throw new Error('store closed');
  const to = inFolder(open.folder, name);
  to.parentDirectory.create({ intermediates: true, idempotent: true });
  new File(uri).copySync(to, { overwrite: true });
}
/** The address of a file in the store now (the app's folder moves with an app update, so only names are ever saved). */
export const keptUri = (name: string): string | null => (open ? inFolder(open.folder, name).uri : null);
export function dropKept(name: string): void {
  if (!open) return;
  try { const f = inFolder(open.folder, name); if (f.exists) f.delete(); } catch { /* already gone */ }
}

/** The open folder as a key-value store (one file per key). `setItem` throws when the text could not be kept. */
export const keptStorage: OutboxStorage = {
  getItem: (key) => readKept(`${key}.json`),
  setItem: (key, value) => writeKept(`${key}.json`, value),
  removeItem: (key) => { try { writeKept(`${key}.json`, null); } catch { /* closed or already gone */ } },
};
