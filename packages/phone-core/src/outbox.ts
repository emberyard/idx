import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { newClientId } from '@idx/protocol/client-id';
import { queueSend } from './thread.ts';

/**
 * IDX-1185 PH-59: messages typed while the Mac is away, kept by a storage adapter.
 * A new store with the same adapter replays them after a restart. The native app passes a file adapter;
 * the web app can pass localStorage. This module does not touch the network.
 */

export interface OutboxStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PhoneOutbox {
  all(): Readonly<Record<string, readonly string[]>>;
  /** Append one message. A blank or a full queue is left as it is. Returns whether it was stored. */
  enqueue(sessionId: string, text: string): boolean;
  /** The queued texts for one chat, oldest first. */
  replay(sessionId: string): readonly string[];
  /** Drop the oldest queued text after it has been sent. */
  shift(sessionId: string): string | null;
  /** Chats whose send failed. A queued offline message is not a failure. */
  failed(): readonly string[];
  markFailed(sessionId: string): void;
  clearFailed(sessionId: string): void;
  subscribe(listener: () => void): () => void;
  version(): number;
}

const clean = (raw: unknown): Record<string, string[]> => {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string[]> = {};
  for (const [id, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue;
    const texts = list.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim());
    if (texts.length > 0) out[id] = texts;
  }
  return out;
};

export function createOutbox(storage: OutboxStorage, key: string = PHONE_WEB.outbox.key): PhoneOutbox {
  const failedKey = `${key}.failed`;
  let data = clean(read(storage, key));
  let failed = readIds(storage, failedKey);
  let rev = 0;
  const listeners = new Set<() => void>();
  const touch = (): void => { rev += 1; for (const listener of listeners) listener(); };

  const save = (): void => {
    const kept = Object.fromEntries(Object.entries(data).filter(([, list]) => list.length > 0));
    if (Object.keys(kept).length === 0) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(kept));
    touch();
  };
  const saveFailed = (): void => {
    if (failed.length === 0) storage.removeItem(failedKey);
    else storage.setItem(failedKey, JSON.stringify(failed));
    touch();
  };

  return {
    all: () => data,
    enqueue(sessionId, text) {
      const prev = data[sessionId] ?? [];
      const next = queueSend(prev, text);
      if (next === prev) return false;
      data = { ...data, [sessionId]: [...next] };
      save();
      return true;
    },
    replay(sessionId) {
      return data[sessionId] ?? [];
    },
    shift(sessionId) {
      const list = data[sessionId] ?? [];
      const first = list[0];
      if (!first) return null;
      const rest = list.slice(1);
      data = rest.length > 0 ? { ...data, [sessionId]: rest } : Object.fromEntries(Object.entries(data).filter(([id]) => id !== sessionId));
      save();
      return first;
    },
    failed: () => failed,
    markFailed(sessionId) {
      if (!sessionId || failed.includes(sessionId)) return;
      failed = [...failed, sessionId];
      saveFailed();
    },
    clearFailed(sessionId) {
      if (!failed.includes(sessionId)) return;
      failed = failed.filter((id) => id !== sessionId);
      saveFailed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    version: () => rev,
  };
}

function readIds(storage: OutboxStorage, key: string): string[] {
  const raw = read(storage, key);
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === 'string' && id !== '');
}

/**
 * ticket 1874: the `clientId` of each message that may still have to be sent again, kept by the same storage as the queue, so a replay after a
 * dropped socket or a restart is the same message to the Mac. `done` once the Mac took or refused it, or the person removed it.
 */
export interface SendIds {
  idFor(sessionId: string, text: string): string;
  done(sessionId: string, text: string): void;
}

export function createSendIds(storage: OutboxStorage, key: string): SendIds {
  type Kept = Array<[sessionId: string, text: string, id: string]>;
  const load = (): Kept => {
    const raw = read(storage, key);
    return Array.isArray(raw) ? (raw as unknown[]).filter((r): r is Kept[number] => Array.isArray(r) && r.length === 3 && r.every((x) => typeof x === 'string')) : [];
  };
  let kept = load();
  const save = (): void => {
    try {
      if (kept.length === 0) storage.removeItem(key);
      else storage.setItem(key, JSON.stringify(kept));
    } catch { /* private mode or full storage: the ids still live for this visit */ }
  };
  const find = (sessionId: string, text: string): number => kept.findIndex((r) => r[0] === sessionId && r[1] === text.trim());
  return {
    idFor(sessionId, text) {
      // No words (a picture alone): it is never queued to go again, and two such messages look the same here. A kept id would swallow the next one.
      if (text.trim() === '') return newClientId();
      const at = find(sessionId, text);
      if (at >= 0) return kept[at]![2];
      const id = newClientId();
      kept = [...kept, [sessionId, text.trim(), id] as Kept[number]].slice(-SEND_IDS_MAX);
      save();
      return id;
    },
    done(sessionId, text) {
      const at = find(sessionId, text);
      if (at < 0) return;
      kept = kept.filter((_, i) => i !== at);
      save();
    },
  };
}

const SEND_IDS_MAX = 100;

export const OUTBOX_QUEUE_MAX = PHONE_CHAT_V2.queueMax;

function read(storage: OutboxStorage, key: string): unknown {
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

/**
 * Ticket 1899: one message on its way from the phone. `queued` = kept on this phone, goes by itself when it can. `sending` = on its way now.
 * `sent` = the Mac has it and its row is about to arrive in the thread (draw it as a plain bubble). `failed` = the Mac refused it, `error`
 * says why (raw: put it through `rpcReason`); it stays until Retry or Remove.
 */
export type OutgoingState = 'queued' | 'sending' | 'sent' | 'failed';
/** A picture of a message: a JPEG file on this phone (already shrunk), and the Mac's id for it when it was put there already. */
export interface OutPicture { uri: string; id?: string | undefined }
export interface OutgoingMessage {
  /** The message's one identity, on the phone and on the Mac, for every try. */
  clientId: string;
  chatId: string;
  text: string;
  pictures: readonly OutPicture[];
  /** When it was typed (this phone's clock). */
  at: number;
  state: OutgoingState;
  error?: string | undefined;
}
/** `ok: false`: the message was not taken; the text stays in the box and `message` is the sentence to show. */
export type SendResult = { ok: true; clientId: string } | { ok: false; reason: 'empty' | 'full' | 'tooLong' | 'notKept'; message: string };
