import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { File, Paths } from 'expo-file-system';
import { alreadyDelivered, createSendQueue, outgoingOf, PictureGoneError, putPhoneImage, sendMayRepeat, type OutgoingMessage, type OutPicture, type Replaced, type SendDelivery, type SendLink, type SendResult } from '@idx/phone-core';
import { newClientId } from '@idx/protocol/client-id';
import { PHONE_REMOTE, RPC_TIMEOUT_MS } from '@idx/protocol/config';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { Message } from '@idx/protocol/schemas';
import { liveConnection } from './live';
import { loadChat } from './net';
import { dropKept, keepFile, keptStorage, keptUri, listKept } from './phoneStore';
import { reviewed } from './review';
import { useApp } from './store';

/**
 * Ticket 1899: the one sender of the app. Every message goes through it, so it goes out whichever screen is open, in order, once.
 *
 * Never twice: a message has one `clientId` from the moment it is typed, saved with it before the first try and used for every try. The Mac
 * writes that id down before it does anything and answers a repeat with the message it already has (ticket 1874). A Mac from before that
 * (no `send.clientId`) is asked for the chat first, and a message found there is not sent again.
 */
/** ticket 1904: why "Send now" on a waiting message changed nothing, for the open chat to say once. */
export const useSendNote = create<{ note: { chatId: string; text: string } | null }>(() => ({ note: null }));

const QUEUE = 'queue';
const PICTURES = 'pictures';

/** Pages of the chat looked through for one message before giving up until the next try. */
const LOOK_BACK_PAGES = 10;

const knowsIds = (): boolean => useApp.getState().compat?.features.has('send.clientId') === true;
/** The saved name of a picture as an address on this phone (anything else is one already). */
const uriOf = (saved: string): string => (saved.startsWith(`${PICTURES}/`) ? keptUri(saved) ?? saved : saved);

const link: SendLink = {
  online: () => liveConnection()?.state === 'online',
  async putPicture(chatId, saved) {
    const conn = liveConnection();
    if (!conn) throw new Error('offline');
    const file = new File(uriOf(saved));
    if (!file.exists) throw new PictureGoneError();
    const bytes = await file.bytes();
    return (await putPhoneImage((m, p) => conn.call(m, { ...p, deviceId: 'self' }), { sessionId: chatId, bytes })).id;
  },
  async send(chatId, input) {
    const conn = liveConnection();
    if (!conn) throw new Error('offline');
    try {
      return await conn.call('session.send', { id: chatId, input });
    } catch (e) {
      // An older Mac would run a slow message a second time if it were repeated: it is shown as failed, and the person decides.
      if (e instanceof RpcError && e.code === RpcErrorCode.Timeout && !knowsIds()) throw new Error(e.message);
      throw e;
    }
  },
  async takeBack(chatId, m, again) {
    const conn = liveConnection();
    if (!conn) return 'unknown';
    const kept = (): 'kept' => { useSendNote.setState({ note: { chatId, text: PHONE_WORK.copy.send.notTaken } }); return 'kept'; };
    try {
      if ((await conn.call('session.cancelQueued', { id: chatId, messageId: m.id })).cancelled === true) return 'free';
    } catch (e) {
      return sendMayRepeat(e) ? 'unknown' : kept();
    }
    // Not given back: read by now, still in the agent's own line, or given back on a try whose answer never came. The Mac's rows say which
    // (asked for here: the rows on this phone may still hold a message that is gone).
    let before: { beforeTs: number; beforeId: string } | null = null;
    for (let page = 0; page < LOOK_BACK_PAGES; page += 1) {
      const limit = PHONE_REMOTE.app.pageSize;
      const { messages }: { messages: Message[] } = await conn.call('session.messages', { id: chatId, limit, ...(before ?? {}) });
      const row = messages.find((x) => x.id === m.id);
      if (row) return row.queued ? kept() : 'read';
      const oldest: Message | undefined = messages[0];
      if (!oldest || messages.length < limit || oldest.ts < m.ts) return again ? 'free' : 'read';
      before = { beforeTs: oldest.ts, beforeId: oldest.id };
    }
    return 'unknown';
  },
  async arrived(m, firstTryAt) {
    if (knowsIds()) return 'no';
    const conn = liveConnection();
    if (!conn) return 'unknown';
    try { await loadChat(conn, m.chatId); } catch { return 'unknown'; }
    const rows = useApp.getState().chats[m.chatId]?.messages ?? [];
    const there = m.text !== '' ? alreadyDelivered(rows, m.text, firstTryAt)
      : rows.some((r) => r.role === 'user' && r.ts >= firstTryAt && r.parts.some((p) => p.type === 'image'));
    return there ? 'yes' : 'no';
  },
};

const queue = createSendQueue(link, { key: QUEUE });
export const sendQueue = queue;

const picturesOf = (items: readonly OutgoingMessage[]): Set<string> => new Set(items.flatMap((m) => m.pictures.map((p) => p.uri)).filter((u) => u.startsWith(`${PICTURES}/`)));
/** Pictures on disk that no waiting message has (sent, or taken back earlier) are deleted when the app starts. */
function sweepPictures(): void {
  const used = picturesOf(queue.items());
  for (const f of listKept(PICTURES)) if (!used.has(`${PICTURES}/${f.name}`)) dropKept(`${PICTURES}/${f.name}`);
}

/** A sent message's pictures are deleted once its bubble has gone. (One taken back keeps them: Edit may put them back in the box.) */
let wasSent: readonly OutgoingMessage[] = [];
queue.subscribe(() => {
  const now = queue.items();
  for (const m of wasSent) if (!now.some((x) => x.clientId === m.clientId)) for (const u of picturesOf([m])) dropKept(u);
  wasSent = now.filter((m) => m.state === 'sent' && m.pictures.length > 0);
});

/** Reads the queue of the store that was just opened. */
export function openSender(): void {
  queue.open(keptStorage);
  takeOldOutbox();
  sweepPictures();
}
/** The phone was unpaired: nothing waits any more, in memory or on disk (the files go with the store's folder). */
export function closeSender(): void { queue.open(null); }
/** Connected: every waiting message goes now. */
export const kickSender = (): void => queue.kick();

/** The queue of the version before this one (texts only, in the cache folder) is taken over once, ids and all, then its files are deleted. */
function takeOldOutbox(): void {
  const old = (name: string): File => new File(Paths.cache, `idx-phone-outbox${name}.json`);
  const read = (f: File): unknown => { try { return f.exists ? JSON.parse(f.textSync()) as unknown : null; } catch { return null; } };
  try {
    const file = old('');
    const texts = read(file);
    const ids = read(old('.ids'));
    // The first try was at most one call before the text was written down.
    const triedAt = (file.exists ? file.lastModified ?? Date.now() : Date.now()) - RPC_TIMEOUT_MS;
    const added: string[] = [];
    let kept = true;
    if (typeof texts === 'object' && texts !== null) {
      for (const [chatId, list] of Object.entries(texts)) {
        for (const text of Array.isArray(list) ? list : []) {
          if (typeof text !== 'string') continue;
          const row = Array.isArray(ids) ? (ids as unknown[]).find((r): r is [string, string, string] => Array.isArray(r) && r[0] === chatId && r[1] === text.trim() && typeof r[2] === 'string' && !added.includes(r[2])) : undefined;
          const r = queue.add(chatId, { text }, { ...(row ? { clientId: row[2], triedAt } : {}), ...(file.exists && file.lastModified ? { at: file.lastModified } : {}) });
          if (r.ok) added.push(r.clientId);
          else if (r.reason !== 'empty') kept = false;
        }
      }
    }
    // All or nothing: with no room to write, the old files stay the one copy and are taken over at the next start.
    if (!kept) for (const id of added) queue.remove(id);
    if (kept) for (const name of ['', '.ids', '.failed']) { const f = old(name); if (f.exists) f.delete(); }
  } catch { /* nothing to take over */ }
}

/**
 * Takes a message from the box. `ok: true` = it is kept and goes by itself, whichever screen is open: clear the box. `ok: false` = it
 * was NOT taken: leave the text in the box and show `message` (empty for an empty message).
 */
export function sendMessage(chatId: string, input: { text: string; pictures?: readonly OutPicture[]; delivery?: SendDelivery; replaces?: Replaced; once?: boolean }): SendResult {
  // Each picture is copied next to the queue: the file the picker made is in a folder iOS clears.
  const pictures = (input.pictures ?? []).map((p): OutPicture => {
    const name = `${PICTURES}/${newClientId()}.jpg`;
    try { keepFile(p.uri, name); return { ...p, uri: name }; } catch { return { ...p }; }
  });
  // Ticket 1970: a draft's picture is deleted when the box is emptied, so a message that could not copy it is not taken.
  if (pictures.some((p) => p.uri.includes('/draft-pictures/'))) {
    for (const p of pictures) if (p.uri.startsWith(`${PICTURES}/`)) dropKept(p.uri);
    return { ok: false, reason: 'notKept', message: PHONE_CONNECTION.sending.copy.pictureNotKept };
  }
  const r = queue.add(chatId, { text: input.text, pictures, delivery: input.delivery, replaces: input.replaces, once: input.once });
  // Copies no waiting message holds: refused, or it was already on its way.
  const held = r.ok ? queue.items().find((m) => m.clientId === r.clientId) : undefined;
  for (const p of pictures) if (p.uri.startsWith(`${PICTURES}/`) && !held?.pictures.some((x) => x.uri === p.uri)) dropKept(p.uri);
  // ticket 1904: answering a result judges it. With the Mac away the mark stays until the message is there (a new turn clears it).
  const conn = liveConnection();
  if (r.ok && conn?.state === 'online') reviewed(conn, chatId);
  return r;
}

const shown = (m: OutgoingMessage): OutgoingMessage => (m.pictures.some((p) => p.uri.startsWith(`${PICTURES}/`)) ? { ...m, pictures: m.pictures.map((p) => ({ ...p, uri: uriOf(p.uri) })) } : m);

/** Sends a `failed` message again, in its place in line, under the same id. A `queued` one is tried now. */
export const retryOutgoing = (clientId: string): void => queue.retry(clientId);
/** Takes a message off the phone (Remove, or Edit: put the returned text in the box). Null = it is being sent. With `triedAt` set the Mac may have it: offer no Edit while it waits. */
export function removeOutgoing(clientId: string): OutgoingMessage | null {
  const m = queue.remove(clientId);
  return m ? shown(m) : null;
}

/** A message of this chat that waits on the phone because the Mac is away: its list row says so. */
export function useWaitsForMac(chatId: string): boolean {
  const offline = useApp((s) => s.conn !== 'online');
  const queued = useSyncExternalStore(queue.subscribe, () => queue.items().some((m) => m.chatId === chatId && m.state === 'queued'));
  return offline && queued;
}

const NO_ROWS: readonly Message[] = [];
/** The messages of a chat that are not yet rows of the thread, oldest first: draw each as a bubble under the last row. */
export function useOutgoing(chatId: string): { items: readonly OutgoingMessage[]; retry: (clientId: string) => void; remove: (clientId: string) => OutgoingMessage | null } {
  const all = useSyncExternalStore(queue.subscribe, queue.items);
  const mine = useMemo(() => all.filter((m) => m.chatId === chatId), [all, chatId]);
  const rows = useApp((s) => (mine.length > 0 ? s.chats[chatId]?.messages : undefined)) ?? NO_ROWS;
  const { items, there } = useMemo(() => { const o = outgoingOf(mine, chatId, rows); return { items: o.items.map(shown), there: o.there }; }, [mine, chatId, rows]);
  useEffect(() => { for (const m of there) queue.shown(m.clientId); }, [there]);
  return { items, retry: retryOutgoing, remove: removeOutgoing };
}
