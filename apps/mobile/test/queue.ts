/** What waits to be sent, per chat, read from the app's one queue (for tests that drive it without a screen). */
import { sendMessage, sendQueue } from '../src/sender';
import { useApp } from '../src/store';

const queuedOf = (id: string) => sendQueue.items().filter((m) => m.chatId === id && m.state === 'queued');

export const phoneOutbox = {
  all: (): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const m of sendQueue.items()) if (m.state === 'queued') (out[m.chatId] ??= []).push(m.text);
    return out;
  },
  enqueue: (chatId: string, text: string): boolean => sendMessage(chatId, { text }).ok,
  /** Empty while connected: the sender alone sends what waits. */
  replay: (chatId: string): string[] => (useApp.getState().conn === 'online' ? [] : queuedOf(chatId).map((m) => m.text)),
  shift: (chatId: string): string | null => { const first = queuedOf(chatId)[0]; return first ? sendQueue.remove(first.clientId)?.text ?? null : null; },
  failed: (): string[] => [...new Set(sendQueue.items().filter((m) => m.state === 'failed').map((m) => m.chatId))],
};
