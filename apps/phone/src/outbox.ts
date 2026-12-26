import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createSendQueue, outgoingOf, putPhoneImage, type OutboxStorage, type OutgoingMessage, type SendLink } from '@idx/phone-core';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Message } from '@idx/protocol/schemas';
import type { Connection } from './connection';
import { usePhone } from './store';

/**
 * Ticket 1920: the web page sends through the same queue as the iPhone app (phone-core): one id for every try, pictures kept with their
 * message, an old message never goes by itself, and a refused one stays on screen. The Mac serves this page, so it always knows those ids.
 */
const storage: OutboxStorage = {
  getItem: (k) => window.localStorage.getItem(k),
  setItem: (k, v) => { window.localStorage.setItem(k, v); },
  removeItem: (k) => { window.localStorage.removeItem(k); },
};

let conn: Connection | null = null;
/** The connection messages go over. Every screen that sends names it. */
export function bindOutbox(c: Connection): void { conn = c; }

/** A picture is kept as a data address, so it can be put on the Mac again after a reload. */
const bytesOf = (uri: string): Uint8Array => Uint8Array.from(window.atob(uri.slice(uri.indexOf(',') + 1)), (ch) => ch.charCodeAt(0));

const link: SendLink = {
  online: () => conn !== null && usePhone.getState().conn === 'online',
  putPicture: async (chatId, uri) => {
    const c = conn;
    if (!c) throw new Error('offline');
    return (await putPhoneImage((m, p) => c.call(m, { ...p, deviceId: 'self' }), { sessionId: chatId, bytes: bytesOf(uri) })).id;
  },
  send: async (chatId, input) => {
    if (!conn) throw new Error('offline');
    return conn.call('session.send', { id: chatId, input });
  },
  arrived: async () => 'no',
};

export const sendQueue = createSendQueue(link, { key: PHONE_WEB.outbox.queueKey });

/** Reads what this browser still has to send (once at load; tests call it again after seeding storage). */
export function openOutbox(): void {
  sendQueue.open(storage);
  takeOldOutbox();
}

/** The lists of the version before (texts only, no time): taken over once. Their age is unknown, so each waits for a tap. */
function takeOldOutbox(): void {
  const { key, idsKey, failedKey } = PHONE_WEB.outbox;
  const read = (k: string): unknown => { try { return JSON.parse(storage.getItem(k) ?? 'null') as unknown; } catch { return null; } };
  try {
    const texts = read(key);
    const ids = read(idsKey);
    let kept = true;
    for (const [chatId, list] of Object.entries(typeof texts === 'object' && texts !== null ? texts : {})) {
      for (const text of Array.isArray(list) ? list : []) {
        if (typeof text !== 'string') continue;
        const row = Array.isArray(ids) ? (ids as unknown[]).find((r): r is [string, string, string] => Array.isArray(r) && r[0] === chatId && r[1] === text.trim() && typeof r[2] === 'string') : undefined;
        const r = sendQueue.add(chatId, { text }, { at: 0, ...(row ? { clientId: row[2], triedAt: 0 } : {}) });
        if (!r.ok && r.reason !== 'empty') kept = false;
      }
    }
    if (kept) for (const k of [key, idsKey, failedKey]) storage.removeItem(k);
  } catch { /* private mode: nothing to take over */ }
}

openOutbox();

/** The messages of a chat that are not yet rows of its thread. */
export function useOutgoing(chatId: string, rows: readonly Message[]): readonly OutgoingMessage[] {
  const all = useSyncExternalStore(sendQueue.subscribe, sendQueue.items);
  const { items, there } = useMemo(() => outgoingOf(all, chatId, rows), [all, chatId, rows]);
  useEffect(() => { for (const m of there) sendQueue.shown(m.clientId); }, [there]);
  return items;
}
