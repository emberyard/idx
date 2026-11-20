import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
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
