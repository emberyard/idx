import { useCallback, useRef, useState } from 'react';
import { create } from 'zustand';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { attachmentErrorWords, putPhoneImage, type AttachmentPutCall } from '@idx/phone-core';
import { newClientId } from '@idx/protocol/client-id';
import { INTERRUPT, PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { addToDraft } from '../drafts';
import { dropKept, keepFile, keptStorage, keptUri, listKept } from '../phoneStore';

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
    add: 'Add a picture',
    noImages: 'This agent cannot read images',
    remove: 'Remove picture',
    uploading: 'Sending picture',
    cameraDenied: 'Allow the camera in Settings to take a photo.',
    libraryDenied: 'Allow photos in Settings to attach a picture.',
    tooMany: (n: number) => `A message can carry ${n} pictures.`,
    failed: (n: number, why: string) => `Picture ${n}: ${why} Remove it to send.`,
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

export type AttachItem = { key: string; uri: string; status: 'working' | 'ready' | 'error'; id?: string; error?: string; /** Its name in the phone's store. */ kept?: string };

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

type Held = { items: AttachItem[]; notice: string | null };
const NONE: Held = { items: [], notice: null };
/** Where the chosen pictures are copied, and the list of which draft has which. Not the sender's folder, which it sweeps. */
const FOLDER = 'draft-pictures';
/**
 * Ticket 1899: the chosen pictures live here, per chat (and New chat), not on the screen: Back, Cancel or a swipe down keeps them, and one still
 * being prepared lands even when its screen is gone. Ticket 1970: a copy of each is kept with the drafts, so closing the app keeps them too.
 */
const useHeldStore = create<{ by: Readonly<Record<string, Held>> }>(() => ({ by: {} }));
let heldSeq = 0;
const heldOf = (at: string): Held => useHeldStore.getState().by[at] ?? NONE;
const change = (at: string, fn: (h: Held) => Held) => useHeldStore.setState((s) => ({ by: { ...s.by, [at]: fn(s.by[at] ?? NONE) } }));

function saveHeld(): void {
  const all = Object.entries(useHeldStore.getState().by).flatMap(([at, h]) => {
    const names = h.items.flatMap((i) => (i.kept ? [i.kept] : []));
    return names.length > 0 ? [[at, names] as const] : [];
  });
  try {
    if (all.length === 0) keptStorage.removeItem(FOLDER);
    else keptStorage.setItem(FOLDER, JSON.stringify(Object.fromEntries(all)));
  } catch { /* no store or no room: the pictures are still held in memory */ }
}

/** Reads the pictures of the store that was just opened, and deletes copies no draft has. A damaged list deletes nothing. */
export function openHeld(): void {
  let saved: Record<string, unknown>;
  try { saved = JSON.parse(keptStorage.getItem(FOLDER) ?? '{}') as Record<string, unknown>; } catch { useHeldStore.setState({ by: {} }); return; }
  const used = new Set<string>();
  const by = Object.fromEntries(Object.entries(saved).map(([at, names]) => [at, {
    notice: null,
    items: (Array.isArray(names) ? names : []).flatMap((name): AttachItem[] => {
      const uri = typeof name === 'string' ? keptUri(name) : null;
      if (!uri) return [];
      used.add(name as string);
      return [{ key: `h${heldSeq += 1}`, uri, kept: name as string, status: 'ready' }];
    }),
  }]));
  useHeldStore.setState({ by });
  for (const f of listKept(FOLDER)) if (!used.has(`${FOLDER}/${f.name}`)) dropKept(`${FOLDER}/${f.name}`);
}

/** Forgets the held pictures in memory (the store is closed; the files go or stay with its folder). */
export function closeHeld(): void { useHeldStore.setState({ by: {} }); }

export const heldCount = (at: string): number => heldOf(at).items.length;
export const setHeldNotice = (at: string, text: string | null): void => change(at, (h) => ({ ...h, notice: text }));

/** Puts pictures on the message being written for `at`, whether or not its box is on the screen. */
export async function addHeld(at: string, picked: readonly Picked[], prepare: Prepare = prepareImage): Promise<void> {
  const room = ATTACH.max - heldCount(at);
  if (room <= 0) { setHeldNotice(at, ATTACH.copy.tooMany(ATTACH.max)); return; }
  const take = picked.slice(0, room).map((p) => ({ p, key: `h${heldSeq += 1}` }));
  change(at, (h) => ({
    items: [...h.items, ...take.map(({ p, key }): AttachItem => ({ key, uri: p.uri, status: 'working' }))],
    notice: picked.length > room ? ATTACH.copy.tooMany(ATTACH.max) : null,
  }));
  const patch = (key: string, over: Partial<AttachItem>) => change(at, (h) => ({ ...h, items: h.items.map((i) => (i.key === key ? { ...i, ...over } : i)) }));
  await Promise.all(take.map(async ({ p, key }) => {
    try {
      const prep = await prepare(p);
      if (!heldOf(at).items.some((i) => i.key === key)) return;
      let over: Partial<AttachItem> = { uri: prep.uri };
      try {
        const name = `${FOLDER}/${newClientId()}.jpg`;
        keepFile(prep.uri, name);
        over = { uri: keptUri(name) ?? prep.uri, kept: name };
      } catch { /* not kept: held while the app is open */ }
      patch(key, { ...over, status: 'ready' });
      saveHeld();
    } catch (e) {
      patch(key, { status: 'error', error: attachmentErrorWords(e) });
    }
  }));
}

const appWords = (text: string): boolean => text === INTERRUPT.continuePrompt || text === PHONE_CHAT_V2.copy.askFixText;

/**
 * Ticket 1970: a message taken off its way (Edit, Remove, Discard) goes back onto the message being written for that chat: its words after what
 * is there, its pictures with the chosen ones. Nothing is sent. Words the app wrote itself (Continue, Fix it) are not put there.
 */
export function putBack(chatId: string, m: { text: string; pictures?: ReadonlyArray<{ uri: string }> }): void {
  if (m.text && !appWords(m.text)) addToDraft(chatId, m.text);
  // The size is read again when the picture is prepared.
  if (m.pictures?.length) void addHeld(chatId, m.pictures.map((p) => ({ uri: p.uri, width: 0, height: 0 })));
}

type Taken = { text: string; pictures: ReadonlyArray<{ uri: string }>; replaces?: unknown; takenAt?: number | undefined };

/** A stand-in for a message that still waits on the Mac ("Send now"): that one stays in line there, so nothing of it goes to the box. */
export const standsIn = (m: Taken): boolean => !!m.replaces && m.takenAt === undefined;

/** Taking it off its way puts something into the box. */
export const comesBack = (m: Taken): boolean => !standsIn(m) && (m.pictures.length > 0 || (m.text !== '' && !appWords(m.text)));

/** Why it cannot be taken off now (its pictures would not all fit, and would be lost), else null: it then stays where it is. */
export const noRoomFor = (chatId: string, m: Taken): string | null => (comesBack(m) && heldCount(chatId) + m.pictures.length > ATTACH.max ? ATTACH.copy.tooMany(ATTACH.max) : null);

/** Edit, Remove and Discard of a message that waits on this phone. */
export function keepRemoved(chatId: string, m: Taken): void {
  if (!standsIn(m)) putBack(chatId, m);
}

/**
 * IDX-1528: pictures on a message being written (`key` = the chat's id, or New chat's draft key). The message goes to the app's sender with the
 * pictures' addresses, which copies them and puts them on the Mac.
 */
export function useHeldPictures(o: { key?: string; prepare?: Prepare } = {}) {
  const [own] = useState(() => `own${heldSeq += 1}`);
  const at = o.key ?? own;
  const { items, notice } = useHeldStore((s) => s.by[at] ?? NONE);
  const cfg = useRef(o);
  cfg.current = o;

  const setNotice = useCallback((text: string | null) => setHeldNotice(at, text), [at]);
  const add = useCallback((picked: readonly Picked[]) => addHeld(at, picked, cfg.current.prepare), [at]);
  const drop = (gone: readonly AttachItem[]) => { for (const i of gone) if (i.kept) dropKept(i.kept); };
  const remove = useCallback((key: string) => {
    drop(heldOf(at).items.filter((i) => i.key === key));
    change(at, (h) => ({ items: h.items.filter((i) => i.key !== key), notice: null }));
    saveHeld();
  }, [at]);
  /** The message took them (the sender has its own copies by now). */
  const clear = useCallback(() => {
    drop(heldOf(at).items);
    change(at, () => NONE);
    saveHeld();
  }, [at]);
  return { items, notice, setNotice, add, remove, clear, busy: items.some((i) => i.status === 'working'), count: items.filter((i) => i.status === 'ready').length, failed: items.find((i) => i.status === 'error')?.error ?? null };
}
