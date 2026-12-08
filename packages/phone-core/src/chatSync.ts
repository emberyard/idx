import type { Message } from '@idx/protocol/schemas';

/**
 * IDX-1592 (native Chat): what the phone holds after a snapshot of a chat arrives (a reload on reconnect or on the app coming back).
 * A live event can land while the snapshot request is in flight; the snapshot was cut before it, so replacing the list would lose that
 * message (and the next event would then look like a gap). Messages the snapshot lacks that are NEWER than its newest are kept, once each,
 * in time order. A message the snapshot lacks that is older was removed on the Mac and stays removed.
 */
export function mergeSnapshot(local: readonly Message[], snapshot: readonly Message[]): Message[] {
  if (local.length === 0) return [...snapshot];
  const have = new Set(snapshot.map((m) => m.id));
  const newest = snapshot.reduce((t, m) => Math.max(t, m.ts), 0);
  const later = local.filter((m) => !have.has(m.id) && m.ts > newest);
  if (later.length === 0) return [...snapshot];
  return [...snapshot, ...later].sort((a, b) => a.ts - b.ts);
}

/**
 * A send cut by a dropped connection may have reached the Mac before the drop. After the reload, if the chat already holds a user message
 * with exactly that text at or after the moment the phone sent it, it was delivered: the phone must not send it again.
 */
export function alreadyDelivered(messages: readonly Pick<Message, 'role' | 'parts' | 'ts'>[], text: string, sentAt: number): boolean {
  const want = text.trim();
  if (!want) return false;
  return messages.some((m) => m.role === 'user' && m.ts >= sentAt && m.parts.some((p) => p.type === 'text' && p.text.trim() === want));
}
