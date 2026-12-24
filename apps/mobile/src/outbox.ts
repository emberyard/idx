import { createSendIds, type PhoneOutbox } from '@idx/phone-core';
import { RPC_TIMEOUT_MS } from '@idx/protocol/config';
import { keptStorage } from './phoneStore';
import { sendQueue } from './sender';
import { useApp } from './store';

/**
 * Ticket 1899: the old outbox by name, over the one queue in `sender.ts`, for the callers not yet moved to `sendMessage` / `useOutgoing`.
 * While connected `replay` is empty: the sender alone sends what waits, so no screen may send it too.
 */
const marks = new Set<string>();
let rev = 0;
const listeners = new Set<() => void>();
const touch = (): void => { rev += 1; for (const l of [...listeners]) l(); };
sendQueue.subscribe(touch);

/** ticket 1874: the ids of messages a screen sends itself and may have to send again (kept across a restart). */
export const phoneSendIds = createSendIds(keptStorage, 'send-ids');

const queuedOf = (id: string) => sendQueue.items().filter((m) => m.chatId === id && m.state === 'queued');

export const phoneOutbox: PhoneOutbox = {
  all: () => {
    const out: Record<string, string[]> = {};
    for (const m of sendQueue.items()) if (m.state === 'queued') (out[m.chatId] ??= []).push(m.text);
    return out;
  },
  enqueue(sessionId, text) {
    const tried = phoneSendIds.held(sessionId, text);
    // The first try was at most one call ago.
    const r = sendQueue.add(sessionId, { text }, tried ? { clientId: tried, triedAt: Date.now() - RPC_TIMEOUT_MS } : undefined);
    // The queue has the id now: the same words typed again are a new message.
    if (r.ok && tried) phoneSendIds.done(sessionId, text);
    return r.ok;
  },
  replay: (sessionId) => (useApp.getState().conn === 'online' ? [] : queuedOf(sessionId).map((m) => m.text)),
  shift(sessionId) {
    const first = queuedOf(sessionId)[0];
    return first ? sendQueue.remove(first.clientId)?.text ?? null : null;
  },
  failed: () => [...new Set([...marks, ...sendQueue.items().filter((m) => m.state === 'failed').map((m) => m.chatId)])],
  markFailed(sessionId) { if (sessionId && !marks.has(sessionId)) { marks.add(sessionId); touch(); } },
  clearFailed(sessionId) { if (marks.delete(sessionId)) touch(); },
  subscribe(listener) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  version: () => rev,
};
