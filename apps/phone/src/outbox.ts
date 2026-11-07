import { queueSend } from '@idx/phone-core';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';

/** Messages typed while the Mac is away, kept on this phone until they send. One list per chat. */
const KEY = PHONE_WEB.outbox.key;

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
  } catch { /* private mode: the queue still lives for this visit */ }
}

export function enqueue(all: Record<string, readonly string[]>, sessionId: string, text: string): Record<string, readonly string[]> {
  const next = queueSend(all[sessionId] ?? [], text);
  if (next === (all[sessionId] ?? [])) return all;
  return { ...all, [sessionId]: next };
}
