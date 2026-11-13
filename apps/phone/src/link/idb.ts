import type { StoredKey } from './keys.ts';

const DB = 'idx-link';
const STORE = 'device';
const KEY = 'self';

export interface LinkRecord {
  stored: StoredKey;
  kind: 'browser' | 'guest';
  name: string;
  macId: string;
  relayUrl: string;
  deviceId?: string;
  /** Absolute guest expiry, ms. The host's clock is the one that counts. Browsers omit it. */
  expiresAt?: number;
  passkeyId?: string;
  passkeyAt?: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('idb'));
  });
}

export async function saveRecord(record: LinkRecord): Promise<void> {
  // The relay bearer is memory-only. A reload pairs again. IndexedDB must not keep a copy a page script can read.
  const clean = { ...record } as LinkRecord & { relayToken?: string };
  delete clean.relayToken;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(clean, KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('idb'));
  });
  db.close();
}

export async function loadRecord(): Promise<LinkRecord | null> {
  const db = await openDb();
  const row = await new Promise<LinkRecord | null>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(KEY);
    req.onsuccess = () => resolve((req.result as LinkRecord | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('idb'));
  });
  db.close();
  return row;
}

export async function clearRecord(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('idb'));
  });
  db.close();
}
