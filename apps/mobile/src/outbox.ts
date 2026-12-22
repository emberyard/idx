import { File, Paths } from 'expo-file-system';
import { createSendIds, createOutbox, type OutboxStorage } from '@idx/phone-core';

const OUTBOX_KEY = 'idx-phone-outbox';
/** One value and one file per key: the queued texts and the failed-send list must never overwrite each other. */
const values = new Map<string, string>();
const fileFor = (key: string): File => new File(Paths.cache, `${key}.json`);

/** The saved copy, read once per key when memory has none (after a relaunch). A missing or unreadable file reads as nothing. */
function readDisk(key: string): string | null {
  try {
    const f = fileFor(key);
    if (!f.exists) return null;
    const text = f.textSync();
    return typeof text === 'string' && text ? text : null;
  } catch {
    return null;
  }
}

/**
 * Writes to one file run one after another, and only the newest value is written once the one in progress ends:
 * an older write that finishes late can never leave a stale queue on disk. `null` = delete the file.
 */
const latest = new Map<string, string | null>();
const writing = new Set<string>();
function persist(key: string, value: string | null): void {
  latest.set(key, value);
  if (writing.has(key)) return;
  writing.add(key);
  void (async () => {
    try {
      while (latest.has(key)) {
        const v = latest.get(key)!;
        latest.delete(key);
        try {
          const f = fileFor(key);
          if (v === null) { if (f.exists) f.delete(); } else await f.write(v);
        } catch { /* no disk in tests */ }
      }
    } finally {
      writing.delete(key);
    }
  })();
}

const outboxStorage: OutboxStorage = {
  getItem: (key) => {
    const held = values.get(key);
    // '' = removed while running: the file may still be on its way out, so it is not read back.
    if (held !== undefined) return held === '' ? null : held;
    const saved = readDisk(key);
    if (saved !== null) values.set(key, saved);
    return saved;
  },
  setItem: (key, value) => {
    values.set(key, value);
    persist(key, value);
  },
  removeItem: (key) => {
    values.set(key, '');
    persist(key, null);
  },
};
/** Queued sends survive leaving the chat and a relaunch: memory is the source while running, the file is read back at launch. */
export const phoneOutbox = createOutbox(outboxStorage, OUTBOX_KEY);
/** ticket 1874: the ids of messages that may have to be sent again (kept across a restart). */
export const phoneSendIds = createSendIds(outboxStorage, `${OUTBOX_KEY}.ids`);
