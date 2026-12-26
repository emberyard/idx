import type { Message } from '@idx/protocol/schemas';

/**
 * IDX-1592 (native Chat): what the phone holds after a snapshot of a chat arrives (a reload on reconnect or on the app coming back).
 * A live event can land while the snapshot request is in flight; the snapshot was cut before it, so replacing the list would lose that
 * message (and the next event would then look like a gap). Messages the snapshot lacks that are NEWER than its newest are kept, once each,
 * in time order. A message inside the snapshot's span that it lacks was removed on the Mac and stays removed.
 *
 * Ticket 1899: rows ABOVE the snapshot (pages loaded by scrolling up) are kept too, but only when the snapshot joins onto them: its first
 * row is one the phone holds, at or before `gapAfter` (the last row held when events may have been missed). Otherwise there would be a hole
 * in the middle of the chat that nobody can see, so they are dropped and can be loaded again. `whole` = the snapshot is the entire chat.
 */
export function joinSnapshot(local: readonly Message[], snapshot: readonly Message[], o: { gapAfter?: string | null | undefined; whole?: boolean | undefined } = {}): { messages: Message[]; keptOlder: boolean } {
  if (local.length === 0) return { messages: [...snapshot], keptOlder: false };
  const have = new Set(snapshot.map((m) => m.id));
  const newest = snapshot.reduce((t, m) => Math.max(t, m.ts), 0);
  const first = snapshot[0];
  const at = first ? local.findIndex((m) => m.id === first.id) : -1;
  const gapAt = o.gapAfter == null ? local.length : local.findIndex((m) => m.id === o.gapAfter);
  const older = !o.whole && at > 0 && at <= gapAt ? local.slice(0, at).filter((m) => !have.has(m.id)) : [];
  const later = local.filter((m) => !have.has(m.id) && m.ts > newest);
  const body = later.length === 0 ? [...snapshot] : [...snapshot, ...later].sort((a, b) => a.ts - b.ts);
  return { messages: older.length === 0 ? body : [...older, ...body], keptOlder: older.length > 0 };
}
/** The snapshot plus what arrived after it; nothing above it. */
export const mergeSnapshot = (local: readonly Message[], snapshot: readonly Message[]): Message[] => joinSnapshot(local, snapshot, { whole: true }).messages;

/** Ticket 1899: an older page (oldest first) put above what is held, each row once. */
export function prependPage(local: readonly Message[], page: readonly Message[]): Message[] {
  const have = new Set(local.map((m) => m.id));
  return [...page.filter((m) => !have.has(m.id)), ...local];
}

/**
 * Ticket 1899: the copy of a chat kept on the phone: its newest `rows` rows, long tool outputs and inputs cut, and no more than `maxChars`
 * in all (the oldest rows go first). What is still being written is left out; the refresh brings it.
 */
export function trimForSaving(messages: readonly Message[], o: { rows: number; toolChars: number; maxChars: number }): Message[] {
  const cut = (t: string): string => (t.length > o.toolChars ? `…${t.slice(-o.toolChars)}` : t);
  const kept: Message[] = [];
  let size = 0;
  for (let i = messages.length - 1; i >= 0 && kept.length < o.rows; i -= 1) {
    const m = messages[i]!;
    if (m.partial) continue;
    const row: Message = { ...m, parts: m.parts.map((p) => {
      if (p.type === 'tool_result') { const { data: _data, ...rest } = p; return { ...rest, output: cut(p.output) }; }
      if (p.type === 'tool_use' && JSON.stringify(p.input ?? null).length > o.toolChars) return { ...p, input: shortInput(p.input, o.toolChars) };
      return p;
    }) };
    size += JSON.stringify(row).length;
    if (size > o.maxChars && kept.length > 0) break;
    kept.push(row);
  }
  return kept.reverse();
}
/** A tool's input with its long texts cut (the short ones, a path or a command, name the step). Anything nested that is long is left out. */
function shortInput(input: unknown, max: number): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return {};
  const each = Math.floor(max / 8);
  return Object.fromEntries(Object.entries(input).flatMap(([k, v]) => {
    if (typeof v === 'string') return [[k, v.length > each ? `${v.slice(0, each)}…` : v]];
    return JSON.stringify(v ?? null).length <= each ? [[k, v]] : [];
  }));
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
