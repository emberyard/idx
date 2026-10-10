import { useCallback, useMemo, useState } from 'react';
import type { IdxPreload } from '../host/preload';
import { preload } from '../host/preload';
import type { AttachmentRef } from '../host/rpc';
import { basename, fileUrl } from '../lib/fileUrl';
import { uid } from '../lib/uid';
import { toast } from '../ui/Toast';

export interface Attachment { id: string; path: string; name: string; kind: 'image' | 'file'; previewUrl: string | null }

export const kindFor = (name: string, mime: string): 'image' | 'file' =>
  mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic)$/i.test(name) ? 'image' : 'file';

export function attachmentFromPath(path: string): Attachment {
  const kind = kindFor(path, '');
  return { id: uid('att'), path, name: basename(path), kind, previewUrl: kind === 'image' ? fileUrl(path) : null };
}

/**
 * Files from a paste or a drop → attachments. Files with an on-disk path are attached as they are.
 * A pasted image without a path is the system clipboard image: main saves it as a PNG (once per
 * paste). A dropped file without a path (e.g. from a web page) is skipped.
 */
export async function attachmentsFromFiles(
  files: readonly File[],
  api: Pick<IdxPreload, 'pathForFile' | 'saveClipboardImage'>,
  source: 'paste' | 'drop',
): Promise<Attachment[]> {
  const out: Attachment[] = [];
  let clipboardUsed = false;
  for (const file of files) {
    let path = api.pathForFile(file);
    if (!path) {
      if (source !== 'paste' || clipboardUsed || !file.type.startsWith('image/')) continue;
      clipboardUsed = true;
      path = (await api.saveClipboardImage()) ?? '';
      if (!path) continue;
    }
    out.push(attachmentFromPath(path));
  }
  return out;
}

export function useAttachments() {
  const [items, setItems] = useState<Attachment[]>([]);
  const add = useCallback((list: Attachment[]) => setItems((cur) => [...cur, ...list.filter((a) => !cur.some((c) => c.path === a.path))]), []);
  const addFiles = useCallback(async (files: readonly File[], source: 'paste' | 'drop') => {
    try {
      add(await attachmentsFromFiles(files, preload(), source));
    } catch (e) {
      toast({ title: "Couldn't attach that", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  }, [add]);
  const remove = useCallback((id: string) => setItems((cur) => cur.filter((a) => a.id !== id)), []);
  const clear = useCallback(() => setItems([]), []);
  const refs = useMemo<AttachmentRef[]>(() => items.map((a) => ({ path: a.path, kind: a.kind })), [items]);
  return { items, add, addFiles, remove, clear, refs };
}
