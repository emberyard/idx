import { COMPOSER } from '#config';
import type { PreparedAttachment } from '@idx/desktop/bridge';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { IdxPreload } from '../host/preload';
import { preload } from '../host/preload';
import type { AttachmentRef } from '../host/rpc';
import { basename, fileUrl } from '../lib/fileUrl';
import { uid } from '../lib/uid';
import { toast } from '../ui/Toast';
import { composeMessage, pasteSummary } from './paste';
import type { SavedAttachment } from '../store/restoreMemory';

export type Attachment =
  | { id: string; kind: 'image' | 'file' | 'dir'; path: string; name: string; previewUrl: string | null }
  /** a long paste, kept out of the text box and sent as a fenced block. */
  | { id: string; kind: 'text'; path: null; name: string; previewUrl: null; text: string; lines: number; preview: string };
export type PathAttachment = Extract<Attachment, { path: string }>;
export type TextAttachment = Extract<Attachment, { kind: 'text' }>;

const CLIPBOARD_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/i;
const IMAGE_EXT = new RegExp(`\\.(${[...COMPOSER.imageExtensions, ...COMPOSER.convertibleImageExtensions].join('|')})$`, 'i');

export const kindFor = (name: string, mime: string): 'image' | 'file' =>
  mime.startsWith('image/') || IMAGE_EXT.test(name) ? 'image' : 'file';

export function attachmentFromPath(path: string, kind: 'image' | 'file' | 'dir' = kindFor(path, '')): PathAttachment {
  return { id: uid('att'), path, name: basename(path), kind, previewUrl: kind === 'image' ? fileUrl(path) : null };
}

export function textAttachment(text: string): TextAttachment {
  const { lines, preview } = pasteSummary(text);
  return { id: uid('att'), kind: 'text', path: null, name: 'Pasted text', previewUrl: null, text, lines, preview };
}

/**
 * Files from a paste or a drop → on-disk paths. Files with a path are used as they are. A pasted image without a
 * path is the system clipboard image: main saves it as a PNG (once per paste). Anything else without a path (e.g.
 * dragged out of a web page) is counted as skipped.
 */
export async function pathsFromFiles(
  files: readonly File[],
  api: Pick<IdxPreload, 'pathForFile' | 'saveClipboardImage'>,
  source: 'paste' | 'drop',
): Promise<{ paths: string[]; skipped: number }> {
  const paths: string[] = [];
  let skipped = 0;
  let clipboardUsed = false;
  for (const file of files) {
    let path = api.pathForFile(file);
    if (!path && source === 'paste' && !clipboardUsed && file.type.startsWith('image/')) {
      clipboardUsed = true;
      path = (await api.saveClipboardImage()) ?? '';
    }
    if (path) paths.push(path);
    else if (!(source === 'paste' && clipboardUsed && file.type.startsWith('image/'))) skipped += 1;
  }
  return { paths, skipped };
}

const REASONS: Record<Extract<PreparedAttachment, { ok: false }>['reason'], string> = {
  missing: 'not found',
  'too-large': `over ${COMPOSER.maxFileLabel}`,
  'unsupported-image': 'image format not supported',
  'unreadable-image': "image couldn't be read",
};

/** Prepared results → attachments + human reasons for the refused ones. */
export function fromPrepared(results: readonly PreparedAttachment[]): { ok: PathAttachment[]; refused: string[] } {
  const ok: PathAttachment[] = [];
  const refused: string[] = [];
  for (const r of results) {
    // Clipboard images are saved as `<uuid>.png`: show them as what they are.
    if (r.ok) ok.push({ ...attachmentFromPath(r.sendPath, r.kind), name: CLIPBOARD_NAME.test(basename(r.path)) ? 'Pasted image' : basename(r.path) });
    else refused.push(`${basename(r.path)}: ${REASONS[r.reason]}`);
  }
  return { ok, refused };
}

export function useAttachments() {
  const [items, setItems] = useState<Attachment[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const add = useCallback((list: readonly Attachment[]) => {
    const cur = itemsRef.current;
    const fresh = list.filter((a) => a.kind === 'text' || !cur.some((c) => c.path === a.path));
    const room = Math.max(0, COMPOSER.maxAttachments - cur.length);
    if (fresh.length > room) toast({ title: `Up to ${COMPOSER.maxAttachments} attachments per message`, description: `${fresh.length - room} not added.`, tone: 'warning' });
    const next = [...cur, ...fresh.slice(0, room)];
    itemsRef.current = next;
    setItems(next);
  }, []);

  /** Every path goes through main first: missing / too large are refused, images Claude would refuse are re-encoded. */
  const addPaths = useCallback(async (input: readonly string[], skipped = 0): Promise<number> => {
    let paths = input;
    let added = 0;
    const refused: string[] = [];
    const room = Math.max(0, COMPOSER.maxAttachments - itemsRef.current.length);
    if (paths.length > room) toast({ title: `Up to ${COMPOSER.maxAttachments} attachments per message`, description: `${paths.length - room} not added.`, tone: 'warning' });
    paths = paths.slice(0, room);
    if (paths.length > 0) {
      const results = await preload().prepareAttachments(paths);
      const r = fromPrepared(results);
      add(r.ok);
      added = r.ok.length;
      refused.push(...r.refused);
    }
    if (skipped > 0) refused.push(`${skipped} item${skipped === 1 ? '' : 's'} without a file on disk (drag from Finder instead)`);
    if (refused.length > 0) toast({ title: refused.length === 1 ? "Couldn't attach 1 item" : `Couldn't attach ${refused.length} items`, description: refused.join(' · '), tone: 'warning' });
    return added;
  }, [add]);

  const addFiles = useCallback(async (files: readonly File[], source: 'paste' | 'drop') => {
    try {
      const { paths, skipped } = await pathsFromFiles(files, preload(), source);
      await addPaths(paths, skipped);
    } catch (e) {
      toast({ title: "Couldn't attach that", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  }, [addPaths]);
  const addText = useCallback((text: string) => add([textAttachment(text)]), [add]);
  const remove = useCallback((id: string) => setItems((cur) => { const next = cur.filter((a) => a.id !== id); itemsRef.current = next; return next; }), []);
  const clear = useCallback(() => { itemsRef.current = []; setItems([]); }, []);
  /** Polish A: swap in another chat's saved attachments (switching chats, relaunch restore). */
  const reset = useCallback((list: readonly Attachment[]) => { const next = [...list]; itemsRef.current = next; setItems(next); }, []);
  const refs = useMemo<AttachmentRef[]>(() => items.flatMap((a) => (a.kind === 'text' ? [] : [{ path: a.path, kind: a.kind === 'image' ? 'image' as const : 'file' as const }])), [items]);
  const texts = useMemo(() => items.filter((a): a is TextAttachment => a.kind === 'text'), [items]);
  /** The message text with every pasted-text attachment appended in its own fence. */
  const compose = useCallback((body: string) => composeMessage(body, texts), [texts]);
  return { items, itemsRef, add, addPaths, addFiles, addText, remove, clear, reset, refs, texts, compose };
}

/** Polish A: attachments ↔ their saved form (previews are rebuilt from the path; pasted text from its text). */
export function saveAttachments(list: readonly Attachment[]): SavedAttachment[] {
  return list.map((a) => (a.kind === 'text' ? { kind: 'text' as const, name: a.name, text: a.text } : { kind: a.kind, path: a.path, name: a.name }));
}
export function loadAttachments(list: readonly SavedAttachment[]): Attachment[] {
  return list.map((a) => (a.kind === 'text' ? { ...textAttachment(a.text), name: a.name } : { ...attachmentFromPath(a.path, a.kind), name: a.name }));
}
