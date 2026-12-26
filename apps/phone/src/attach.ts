import { useCallback, useRef, useState } from 'react';
import { attachmentErrorWords, putPhoneImage, toBase64, type AttachmentPutCall, type OutPicture } from '@idx/phone-core';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';

/**
 * IDX-1817 W-02: pictures on the message being written (the phone web side of `phone.attachment.put`). A file is shrunk in the page when the browser can
 * (longest side `photoLongEdgePx`, JPEG), cut into pieces by phone-core's `putPhoneImage`, and kept as a thumbnail chip until Send. The Mac checks every
 * limit again; this only keeps a normal photo well inside them.
 */
const C = PHONE_WEB.copy.composer;
const A = PHONE_REMOTE.attachments;

export type PhotoItem = { key: string; url: string; status: 'working' | 'ready' | 'error'; id?: string; error?: string; /** The picture itself, as a data address: it goes with its message. */ data?: string };
export type PhotoPrepare = (file: Blob) => Promise<{ bytes: Uint8Array; url: string }>;

/** The size a picture is brought to, or null when it already fits. */
export function shrinkTo(width: number, height: number, edge: number = C.photoLongEdgePx): { w: number; h: number } | null {
  if (!(width > 0) || !(height > 0) || Math.max(width, height) <= edge) return null;
  const k = edge / Math.max(width, height);
  return { w: Math.round(width * k), h: Math.round(height * k) };
}

/** The real preparation: shrink to JPEG with a canvas where the browser can; else the file as it is (the Mac refuses what is too big). */
export const prepareFile: PhotoPrepare = async (file) => {
  const url = typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(file) : '';
  if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
    try {
      const bmp = await createImageBitmap(file);
      const to = shrinkTo(bmp.width, bmp.height) ?? { w: bmp.width, h: bmp.height };
      const canvas = document.createElement('canvas');
      canvas.width = to.w; canvas.height = to.h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bmp, 0, 0, to.w, to.h);
        const jpeg: Blob | null = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', C.photoQuality));
        if (jpeg) return { bytes: new Uint8Array(await jpeg.arrayBuffer()), url };
      }
    } catch { /* fall through to the raw file */ }
  }
  return { bytes: new Uint8Array(await file.arrayBuffer()), url };
};

export function usePhotos(o: { call: AttachmentPutCall; sessionId: string; prepare?: PhotoPrepare }) {
  const [items, setItems] = useState<PhotoItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const counter = useRef(0);
  const live = useRef(items);
  live.current = items;
  const cfg = useRef(o);
  cfg.current = o;
  const patch = (key: string, over: Partial<PhotoItem>) => setItems((cur) => cur.map((i) => (i.key === key ? { ...i, ...over } : i)));
  const add = useCallback(async (files: readonly Blob[]) => {
    const room = A.maxPerMessage - live.current.length;
    if (room <= 0 || files.length === 0) { if (room <= 0) setNotice(C.photoMax(A.maxPerMessage)); return; }
    setNotice(files.length > room ? C.photoMax(A.maxPerMessage) : null);
    const take = files.slice(0, room).map((f) => ({ f, key: `p${counter.current += 1}` }));
    setItems((cur) => [...cur, ...take.map(({ key }): PhotoItem => ({ key, url: '', status: 'working' }))]);
    await Promise.all(take.map(async ({ f, key }) => {
      try {
        const prep = await (cfg.current.prepare ?? prepareFile)(f);
        patch(key, { url: prep.url, data: `data:image/jpeg;base64,${toBase64(prep.bytes)}` });
        const r = await putPhoneImage(cfg.current.call, { sessionId: cfg.current.sessionId, bytes: prep.bytes });
        patch(key, { status: 'ready', id: r.id });
      } catch (e) {
        patch(key, { status: 'error', error: attachmentErrorWords(e) });
      }
    }));
  }, []);
  const remove = useCallback((key: string) => { setItems((cur) => cur.filter((i) => i.key !== key)); setNotice(null); }, []);
  const clear = useCallback(() => { setItems([]); setNotice(null); }, []);
  /** Edit of a message that did not go: its pictures come back to the box. */
  const putBack = useCallback((pictures: readonly OutPicture[]) => {
    setItems((cur) => [...cur, ...pictures.map((p): PhotoItem => ({ key: `p${counter.current += 1}`, url: p.uri, data: p.uri, status: 'ready', ...(p.id ? { id: p.id } : {}) }))]);
  }, []);
  return {
    items, notice, add, remove, clear, putBack,
    ids: items.flatMap((i) => (i.status === 'ready' && i.id ? [i.id] : [])),
    ready: items.flatMap((i): OutPicture[] => (i.status === 'ready' && i.id && i.data ? [{ uri: i.data, id: i.id }] : [])),
    busy: items.some((i) => i.status === 'working'),
    failed: items.find((i) => i.status === 'error')?.error ?? null,
  };
}
