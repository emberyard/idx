import { COMPOSER } from '#config';
import type { PreparedAttachment } from '@idx/desktop/bridge';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { IdxPreload } from '../host/preload';
import { preload } from '../host/preload';
import type { AttachmentRef } from '../host/rpc';
import { basename, fileUrl } from '../lib/fileUrl';
import { uid } from '../lib/uid';
import { toast } from '../ui/Toast';
import { composeMessage, pasteSummary } from './paste';
import type { SavedAttachment } from '../store/restoreMemory';
import { plural } from '../lib/format';

export type Attachment =
  | {
    id: string; kind: 'image' | 'file' | 'dir'; path: string; name: string; previewUrl: string | null;
    /** ticket 346: bytes, when main reported them (the chip says "4.2 KB · PDF"). */
    size?: number | undefined;
    /** ticket 224: the file as the person attached it; Retry reads it again into the app's folder (`path` is the copy). */
    source?: string | undefined;
    /** ticket 224: why this one could not be attached: shown as an error chip (file name, reason, Retry / Remove), never sent. */
    error?: string | undefined;
  }
  /** a long paste, kept out of the text box and sent as a fenced block. */
  | { id: string; kind: 'text'; path: null; name: string; previewUrl: null; text: string; lines: number; preview: string };
export type PathAttachment = Extract<Attachment, { path: string }>;
export type TextAttachment = Extract<Attachment, { kind: 'text' }>;

const CLIPBOARD_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/i;
const IMAGE_EXT = new RegExp(`\\.(${[...COMPOSER.imageExtensions, ...COMPOSER.convertibleImageExtensions].join('|')})$`, 'i');

export const kindFor = (name: string, mime: string): 'image' | 'file' =>
  mime.startsWith('image/') || IMAGE_EXT.test(name) ? 'image' : 'file';

export function attachmentFromPath(path: string, kind: 'image' | 'file' | 'dir' = kindFor(path, ''), name: string = basename(path), source?: string): PathAttachment {
  return { id: uid('att'), path, name, kind, previewUrl: kind === 'image' ? fileUrl(path) : null, ...(source === undefined ? {} : { source }) };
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

export const REASONS: Record<Extract<PreparedAttachment, { ok: false }>['reason'], string> = {
  missing: 'not found (moved or deleted)',
  'not-permitted': 'macOS did not allow reading it: drag it from Finder, or paste it',
  unreadable: "couldn't be read",
  'too-large': `over ${COMPOSER.maxFileLabel}`,
  'unsupported-image': 'image format not supported',
  'unreadable-image': "image couldn't be read",
};

/** Prepared results → attachments + human reasons for the refused ones. */
export function fromPrepared(results: readonly PreparedAttachment[]): { ok: PathAttachment[]; refused: string[] } {
  const ok: PathAttachment[] = [];
  const refused: string[] = [];
  for (const r of results) {
    const name = CLIPBOARD_NAME.test(basename(r.path)) ? 'Pasted image' : basename(r.path);
    // Clipboard images are saved as `<uuid>.png`: show them as what they are.
    if (r.ok) ok.push({ ...attachmentFromPath(r.sendPath, r.kind), name, size: r.size, ...(r.kind === 'image' ? { source: r.path } : {}) });
    // ticket 224: a picture that could not be read stays in the strip as an error chip (name, reason, Retry / Remove).
    else if (isImageName(r.path)) ok.push({ id: uid('att'), kind: 'image', path: r.path, name, previewUrl: null, source: r.path, error: REASONS[r.reason] });
    else refused.push(`${basename(r.path)}: ${REASONS[r.reason]}`);
  }
  return { ok, refused };
}

const isImageName = (path: string): boolean => IMAGE_EXT.test(path);

/** ticket 1925: whose box this is. A file that is ready only after the box moved to another chat (or closed) goes to the draft it was added to. */
export interface AttachOwner {
  key(): string;
  elsewhere(key: string, ready: readonly Attachment[]): void;
}

export interface AttachOrigin { key: string; epoch: number }

export function useAttachments(owner?: AttachOwner) {
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // ticket 1925: files still being saved or prepared, counted per chat: Send in that chat waits for them, no other chat does.
  const [, setTick] = useState(0);
  const pending = useRef(new Set<AttachOrigin>());
  const epochs = useRef(new Map<string, number>());
  const refused = useRef(new Map<string, number>());
  /** Where a file added now belongs. */
  const origin = useCallback((): AttachOrigin => {
    const key = ownerRef.current?.key() ?? '';
    return { key, epoch: epochs.current.get(key) ?? 0 };
  }, []);
  const gaveUp = useCallback((from: AttachOrigin) => (epochs.current.get(from.key) ?? 0) !== from.epoch, []);
  const track = useCallback(async <T,>(work: Promise<T>, from: AttachOrigin = origin()): Promise<T> => {
    const token = { ...from };
    pending.current.add(token);
    setTick((n) => n + 1);
    try { return await work; } finally { pending.current.delete(token); setTick((n) => n + 1); }
  }, [origin]);
  const busy = useCallback((key: string) => [...pending.current].some((t) => t.key === key && !gaveUp(t)), [gaveUp]);
  /** Send without it: whatever this chat still waits for is left out when it arrives. */
  const giveUp = useCallback((key: string) => { epochs.current.set(key, (epochs.current.get(key) ?? 0) + 1); setTick((n) => n + 1); }, []);
  const refuse = useCallback((key: string, n: number) => { refused.current.set(key, (refused.current.get(key) ?? 0) + n); }, []);
  const refusals = useCallback((key: string) => refused.current.get(key) ?? 0, []);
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
  const addPaths = useCallback(async (input: readonly string[], skipped = 0, from: AttachOrigin = origin()): Promise<number> => {
    let paths = input;
    let added = 0;
    const refused: string[] = [];
    const room = Math.max(0, COMPOSER.maxAttachments - itemsRef.current.length);
    if (paths.length > room) toast({ title: `Up to ${COMPOSER.maxAttachments} attachments per message`, description: `${paths.length - room} not added.`, tone: 'warning' });
    paths = paths.slice(0, room);
    if (paths.length > 0) {
      const results = await track(preload().prepareAttachments(paths), from);
      if (gaveUp(from)) return 0;
      const r = fromPrepared(results);
      const own = ownerRef.current;
      if (own && (!mounted.current || own.key() !== from.key)) own.elsewhere(from.key, r.ok);
      else add(r.ok);
      added = r.ok.length;
      refused.push(...r.refused);
    }
    if (skipped > 0) refused.push(`${plural(skipped, 'item')} without a file on disk (drag from Finder instead)`);
    refuse(from.key, refused.length);
    if (refused.length > 0) toast({ title: `Couldn't attach ${plural(refused.length, 'item')}`, description: refused.join(' · '), tone: 'warning' });
    return added;
  }, [add, track, origin, gaveUp, refuse]);

  const addFiles = useCallback(async (files: readonly File[], source: 'paste' | 'drop') => {
    const from = origin();
    try {
      await track((async () => {
        const { paths, skipped } = await pathsFromFiles(files, preload(), source);
        if (!gaveUp(from)) await addPaths(paths, skipped, from);
      })(), from);
    } catch (e) {
      refuse(from.key, 1);
      toast({ title: "Couldn't attach that", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  }, [addPaths, track, origin, gaveUp, refuse]);
  const addText = useCallback((text: string) => add([textAttachment(text)]), [add]);
  const remove = useCallback((id: string) => setItems((cur) => { const next = cur.filter((a) => a.id !== id); itemsRef.current = next; return next; }), []);
  const clear = useCallback(() => { itemsRef.current = []; setItems([]); }, []);
  /** Polish A: swap in another chat's saved attachments (switching chats, relaunch restore). */
  const reset = useCallback((list: readonly Attachment[]) => { const next = [...list]; itemsRef.current = next; setItems(next); }, []);
  /** ticket 224: Retry / re-found: this chip now points at the new copy (or carries the new reason). */
  const replace = useCallback((id: string, next: Attachment) => setItems((cur) => { const out = cur.map((a) => (a.id === id ? { ...next, id } : a)); itemsRef.current = out; return out; }), []);
  const failed = useMemo(() => items.filter((a): a is PathAttachment => a.kind !== 'text' && a.error !== undefined), [items]);
  const refs = useMemo<AttachmentRef[]>(() => items.flatMap((a) => (a.kind === 'text' || a.error !== undefined ? [] : [{ path: a.path, kind: a.kind === 'image' ? 'image' as const : 'file' as const }])), [items]);
  const texts = useMemo(() => items.filter((a): a is TextAttachment => a.kind === 'text'), [items]);
  /** The message text with every pasted-text attachment appended in its own fence. */
  const compose = useCallback((body: string) => composeMessage(body, texts), [texts]);
  return { items, itemsRef, origin, busy, giveUp, refusals, track, add, addPaths, addFiles, addText, remove, clear, reset, replace, failed, refs, texts, compose };
}

/** Polish A: attachments ↔ their saved form (previews are rebuilt from the path; pasted text from its text). */
export function saveAttachments(list: readonly Attachment[]): SavedAttachment[] {
  return list.filter((a) => a.kind === 'text' || a.error === undefined).map((a) => (a.kind === 'text' ? { kind: 'text' as const, name: a.name, text: a.text } : { kind: a.kind, path: a.path, name: a.name, ...(a.size === undefined ? {} : { size: a.size }) }));
}
export function loadAttachments(list: readonly SavedAttachment[]): Attachment[] {
  return list.map((a) => (a.kind === 'text' ? { ...textAttachment(a.text), name: a.name } : { ...attachmentFromPath(a.path, a.kind), name: a.name, ...(a.size === undefined ? {} : { size: a.size }) }));
}
