import { createSendIds, queueSend } from '@idx/phone-core';
import { newClientId } from '@idx/protocol/client-id';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';

/** ticket 1874: the ids of messages that may have to be sent again (kept across a reload). */
export const sendIds = createSendIds({
  getItem: (k) => window.localStorage.getItem(k),
  setItem: (k, v) => { window.localStorage.setItem(k, v); },
  removeItem: (k) => { window.localStorage.removeItem(k); },
}, PHONE_WEB.outbox.idsKey);
export { newClientId };

/** Messages typed while the Mac is away, kept on this phone until they send. One list per chat. */
const KEY = PHONE_WEB.outbox.key;
const FAILED_KEY = PHONE_WEB.outbox.failedKey;
let version = 0;
const listeners = new Set<() => void>();
function bump(): void {
  version += 1;
  for (const listener of listeners) listener();
}
export function subscribeOutbox(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function outboxVersion(): number {
  return version;
}

export function readOutbox(): Record<string, readonly string[]> {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object') return {};
    const out: Record<string, string[]> = {};
    for (const [id, list] of Object.entries(raw)) {
      if (!Array.isArray(list)) continue;
      out[id] = list.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim());
    }
    return out;
  } catch {
    return {};
  }
}

export function writeOutbox(all: Record<string, readonly string[]>): void {
  try {
    const kept = Object.fromEntries(Object.entries(all).filter(([, v]) => v.length > 0));
    if (Object.keys(kept).length === 0) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, JSON.stringify(kept));
    bump();
  } catch { /* private mode: the queue still lives for this visit */ }
}

/** Sends that failed (the Mac rejected them). A message waiting because the Mac is offline is not one of these. */
export function readFailedSends(): readonly string[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(FAILED_KEY) ?? 'null') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((id): id is string => typeof id === 'string' && id !== '');
  } catch {
    return [];
  }
}

export function markFailedSend(sessionId: string): void {
  const cur = new Set(readFailedSends());
  if (cur.has(sessionId)) return;
  cur.add(sessionId);
  try { window.localStorage.setItem(FAILED_KEY, JSON.stringify([...cur])); } catch { /* private mode */ }
  bump();
}

export function clearFailedSend(sessionId: string): void {
  const next = readFailedSends().filter((id) => id !== sessionId);
  try {
    if (next.length === 0) window.localStorage.removeItem(FAILED_KEY);
    else window.localStorage.setItem(FAILED_KEY, JSON.stringify(next));
  } catch { /* private mode */ }
  bump();
}

export function enqueue(all: Record<string, readonly string[]>, sessionId: string, text: string): Record<string, readonly string[]> {
  const next = queueSend(all[sessionId] ?? [], text);
  if (next === (all[sessionId] ?? [])) return all;
  return { ...all, [sessionId]: next };
}
