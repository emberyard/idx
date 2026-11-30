import { useCallback, useRef, useState } from 'react';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { attachmentErrorWords, putPhoneImage, type AttachmentPutCall } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';

/**
 * IDX-1113: sending pictures from the phone. A picture is chosen (library or camera), shrunk on the phone (longest side 2048, JPEG 0.8), cut into
 * pieces and put on the Mac with `phone.attachment.put`; the Mac answers with an opaque id, and the message is sent with those ids. The Mac checks
 * every limit again (type from the bytes, size, count, per hour); this file only keeps a normal photo well inside them.
 */
export const ATTACH = {
  longEdge: 2048,
  quality: 0.8,
  /** IDX-1528: the sheet that holds the rows is a native modal; the system picker is shown only after it has gone (a picker asked for in the same breath is dropped by iOS). */
  sheetCloseMs: 400,
  max: PHONE_REMOTE.attachments.maxPerMessage,
  copy: {
    library: 'Photo library',
    camera: 'Take photo',
    options: 'Chat options',
    add: 'Add a picture',
    noImages: 'This agent cannot read images',
    remove: 'Remove picture',
    uploading: 'Sending picture',
    cameraDenied: 'Allow the camera in Settings to take a photo.',
    libraryDenied: 'Allow photos in Settings to attach a picture.',
    tooMany: (n: number) => `A message can carry ${n} pictures.`,
  },
} as const;

/** Agents that cannot read a picture: the terminal ones (no chat view). Every chat agent the phone starts takes pictures. */
const NO_IMAGES: ReadonlySet<string> = new Set(['dsh', 'shell', 'terminal', 'antigravity']);
export const agentReadsImages = (kind: string | null | undefined): boolean => !kind || !NO_IMAGES.has(kind);

/** The resize that brings the longest side to `longEdge`, or null when the picture already fits. */
export function resizeFor(width: number, height: number, longEdge: number = ATTACH.longEdge): { width: number } | { height: number } | null {
  if (!(width > 0) || !(height > 0) || Math.max(width, height) <= longEdge) return null;
  return width >= height ? { width: longEdge } : { height: longEdge };
}

export interface Picked { uri: string; width: number; height: number }
export interface Pickers {
  library: (limit: number) => Promise<Picked[]>;
  camera: () => Promise<Picked | null>;
}
const asPicked = (a: { uri: string; width: number; height: number }): Picked => ({ uri: a.uri, width: a.width, height: a.height });

/** Waits until the "+" sheet is gone from the screen. */
export const afterSheetCloses = (ms: number = ATTACH.sheetCloseMs): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

const realPickers: Pickers = {
  async library(limit) {
    await afterSheetCloses();
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) throw new Error(ATTACH.copy.libraryDenied);
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: limit > 1, selectionLimit: Math.max(1, limit), quality: 1, exif: false });
    return r.canceled ? [] : r.assets.map(asPicked);
  },
  async camera() {
    await afterSheetCloses();
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error(ATTACH.copy.cameraDenied);
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1, exif: false });
    return r.canceled || !r.assets[0] ? null : asPicked(r.assets[0]);
  },
};
/** The pickers in use. The fixture build swaps them for a bundled picture so a flow can attach without the system picker. */
export const pickers: { current: Pickers } = { current: realPickers };

/** Shrinks a picture and returns its JPEG bytes (this also drops its location data). */
export type Prepare = (p: Picked) => Promise<{ uri: string; bytes: Uint8Array }>;
export const prepareImage: Prepare = async (p) => {
  let ctx = ImageManipulator.manipulate(p.uri);
  const size = resizeFor(p.width, p.height);
  if (size) ctx = ctx.resize(size);
  const ref = await ctx.renderAsync();
  const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: ATTACH.quality });
  return { uri: out.uri, bytes: await new File(out.uri).bytes() };
};

export type AttachItem = { key: string; uri: string; status: 'working' | 'ready' | 'error'; id?: string; error?: string };

/** The pictures on the message being written. */
export function useAttachments(o: { call: AttachmentPutCall; sessionId: string; prepare?: Prepare }) {
  const [items, setItems] = useState<AttachItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const counter = useRef(0);
  const live = useRef(items);
  live.current = items;
  const cfg = useRef(o);
  cfg.current = o;

  const patch = (key: string, over: Partial<AttachItem>) => setItems((cur) => cur.map((i) => (i.key === key ? { ...i, ...over } : i)));
  const add = useCallback(async (picked: readonly Picked[]) => {
    const room = ATTACH.max - live.current.length;
    if (room <= 0) { setNotice(ATTACH.copy.tooMany(ATTACH.max)); return; }
    setNotice(picked.length > room ? ATTACH.copy.tooMany(ATTACH.max) : null);
    const take = picked.slice(0, room).map((p) => ({ p, key: `a${counter.current += 1}` }));
    setItems((cur) => [...cur, ...take.map(({ p, key }): AttachItem => ({ key, uri: p.uri, status: 'working' }))]);
    await Promise.all(take.map(async ({ p, key }) => {
      try {
        const prep = await (cfg.current.prepare ?? prepareImage)(p);
        patch(key, { uri: prep.uri });
        const r = await putPhoneImage(cfg.current.call, { sessionId: cfg.current.sessionId, bytes: prep.bytes });
        patch(key, { status: 'ready', id: r.id });
      } catch (e) {
        patch(key, { status: 'error', error: attachmentErrorWords(e) });
      }
    }));
  }, []);
  const remove = useCallback((key: string) => { setItems((cur) => cur.filter((i) => i.key !== key)); setNotice(null); }, []);
  const clear = useCallback(() => { setItems([]); setNotice(null); }, []);
  const ready = items.filter((i) => i.status === 'ready' && i.id).map((i) => i.id as string);
  return { items, notice, setNotice, add, remove, clear, ids: ready, busy: items.some((i) => i.status === 'working'), failed: items.find((i) => i.status === 'error')?.error ?? null };
}

/**
 * IDX-1528: pictures on a New chat. There is no chat on the Mac yet (and a draft makes nothing until Start), so the pictures are chosen and shrunk
 * here and only put on the Mac, one by one, once the chat exists: `upload` returns the ids for the first message. A picture already put into a
 * chat is kept by id, so a failed first send that is tried again never puts it twice.
 */
export function useHeldPictures(o: { prepare?: Prepare } = {}) {
  const [items, setItems] = useState<AttachItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const counter = useRef(0);
  const live = useRef(items);
  live.current = items;
  const bytes = useRef(new Map<string, Uint8Array>());
  const sent = useRef(new Map<string, { sessionId: string; id: string }>());
  const cfg = useRef(o);
  cfg.current = o;

  const patch = (key: string, over: Partial<AttachItem>) => setItems((cur) => cur.map((i) => (i.key === key ? { ...i, ...over } : i)));
  const add = useCallback(async (picked: readonly Picked[]) => {
    const room = ATTACH.max - live.current.length;
    if (room <= 0) { setNotice(ATTACH.copy.tooMany(ATTACH.max)); return; }
    setNotice(picked.length > room ? ATTACH.copy.tooMany(ATTACH.max) : null);
    const take = picked.slice(0, room).map((p) => ({ p, key: `h${counter.current += 1}` }));
    setItems((cur) => [...cur, ...take.map(({ p, key }): AttachItem => ({ key, uri: p.uri, status: 'working' }))]);
    await Promise.all(take.map(async ({ p, key }) => {
      try {
        const prep = await (cfg.current.prepare ?? prepareImage)(p);
        bytes.current.set(key, prep.bytes);
        patch(key, { uri: prep.uri, status: 'ready' });
      } catch (e) {
        patch(key, { status: 'error', error: attachmentErrorWords(e) });
      }
    }));
  }, []);
  const remove = useCallback((key: string) => { bytes.current.delete(key); sent.current.delete(key); setItems((cur) => cur.filter((i) => i.key !== key)); setNotice(null); }, []);
  const clear = useCallback(() => { bytes.current.clear(); sent.current.clear(); setItems([]); setNotice(null); }, []);
  /** Puts every ready picture on the Mac for this chat, in order, and returns their ids. A failure throws the plain sentence (an Error). */
  const upload = useCallback(async (call: AttachmentPutCall, sessionId: string): Promise<string[]> => {
    const ids: string[] = [];
    for (const it of live.current) {
      if (it.status !== 'ready') continue;
      const done = sent.current.get(it.key);
      if (done && done.sessionId === sessionId) { ids.push(done.id); continue; }
      const b = bytes.current.get(it.key);
      if (!b) continue;
      try {
        const r = await putPhoneImage(call, { sessionId, bytes: b });
        sent.current.set(it.key, { sessionId, id: r.id });
        ids.push(r.id);
      } catch (e) {
        throw new Error(attachmentErrorWords(e));
      }
    }
    return ids;
  }, []);
  return { items, notice, setNotice, add, remove, clear, upload, busy: items.some((i) => i.status === 'working'), count: items.filter((i) => i.status === 'ready').length, failed: items.find((i) => i.status === 'error')?.error ?? null };
}
