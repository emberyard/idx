import { File, Paths } from 'expo-file-system';
import { createOutbox, type OutboxStorage } from '@idx/phone-core';

const OUTBOX_KEY = 'idx-phone-outbox';
/** One value and one file per key: the queued texts and the failed-send list must never overwrite each other. */
const values = new Map<string, string>();
const fileFor = (key: string): File => new File(Paths.cache, `${key}.json`);
const outboxStorage: OutboxStorage = {
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => {
    values.set(key, value);
    try { void fileFor(key).write(value); } catch { /* no disk in tests */ }
  },
  removeItem: (key) => {
    values.delete(key);
    try { const f = fileFor(key); if (f.exists) f.delete(); } catch { /* already gone */ }
  },
};
/** Queued sends survive leaving the chat. The file copy is best-effort; memory is the source the next mount reads. */
export const phoneOutbox = createOutbox(outboxStorage, OUTBOX_KEY);
