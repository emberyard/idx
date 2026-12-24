import { useMemo } from 'react';
import { create } from 'zustand';
import type { OutgoingMessage, OutPicture, SendResult } from '@idx/phone-core';
import { newClientId } from '@idx/protocol/client-id';
import { liveConnection } from './live';

/** Ticket 1899: the one sender of the app. Minimal body; the queue on disk comes next. */
const useQueue = create<{ items: readonly OutgoingMessage[] }>(() => ({ items: [] }));
const patch = (clientId: string, over: Partial<OutgoingMessage> | null): void => useQueue.setState((s) => ({
  items: s.items.flatMap((m) => (m.clientId !== clientId ? [m] : over ? [{ ...m, ...over }] : [])),
}));

function go(m: OutgoingMessage): void {
  const conn = liveConnection();
  if (!conn) return;
  patch(m.clientId, { state: 'sending' });
  void conn.call('session.send', { id: m.chatId, input: { text: m.text, clientId: m.clientId } }).then(
    () => patch(m.clientId, null),
    (e: unknown) => patch(m.clientId, { state: 'failed', error: e instanceof Error ? e.message : String(e) }),
  );
}

/**
 * Takes a message from the box. `ok: true` = it is kept and goes by itself, whichever screen is open: clear the box. `ok: false` = it
 * was NOT taken: leave the text in the box and show `message`.
 */
export function sendMessage(chatId: string, input: { text: string; pictures?: readonly OutPicture[] }): SendResult {
  const m: OutgoingMessage = { clientId: newClientId(), chatId, text: input.text.trim(), pictures: [...(input.pictures ?? [])], at: Date.now(), state: 'queued' };
  useQueue.setState((s) => ({ items: [...s.items, m] }));
  go(m);
  return { ok: true, clientId: m.clientId };
}

/** Sends a `failed` message again, in its place in line, under the same id. */
export function retryOutgoing(clientId: string): void {
  const m = useQueue.getState().items.find((x) => x.clientId === clientId);
  if (m) go(m);
}
/** Takes a message back before it went (Remove, or Edit: put the returned text in the box). Null = too late, it is being sent. */
export function removeOutgoing(clientId: string): OutgoingMessage | null {
  const m = useQueue.getState().items.find((x) => x.clientId === clientId);
  if (!m || m.state === 'sending' || m.state === 'sent') return null;
  patch(clientId, null);
  return m;
}

/** The messages of a chat that are not yet rows of the thread, oldest first: draw each as a bubble under the last row. */
export function useOutgoing(chatId: string): { items: readonly OutgoingMessage[]; retry: (clientId: string) => void; remove: (clientId: string) => OutgoingMessage | null } {
  const all = useQueue((s) => s.items);
  const items = useMemo(() => all.filter((m) => m.chatId === chatId), [all, chatId]);
  return { items, retry: retryOutgoing, remove: removeOutgoing };
}
