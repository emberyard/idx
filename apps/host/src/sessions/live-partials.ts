import type { DeltaEvent } from '@idx/protocol/driver';
import type { Message } from '@idx/protocol/schemas';
import { PERF } from '@idx/protocol/config';

/**
 * IDX-1870: the message each live chat is still writing, in memory only (never the database). A partial is broadcast once and a delta is a
 * tail, so without this a reloaded or second window saw only the person's row while a command ran. `session.messages` adds these rows,
 * marked `partial`, and the live stream goes on writing the same ids. A row goes when its final message is stored or it is removed; a chat's
 * rows go when its turn ends or its CLI goes. Bounded by `PERF.livePartials`.
 */
export class LivePartials {
  /** Per chat, per message id. `null` = grown past the size limit: kept out of pages until it is stored, never shown cut. */
  private readonly chats = new Map<string, Map<string, Message | null>>();

  set(message: Message): void {
    if (this.chats.get(message.sessionId)?.get(message.id) === null) return;
    this.put(message.sessionId, message.id, { ...message, partial: true });
  }

  /** The same append the windows do with a `delta`. `stored`: this id is already a row, so there is nothing still being written. */
  delta(sessionId: string, d: DeltaEvent, now: number, stored: (id: string) => boolean): void {
    let row = this.chats.get(sessionId)?.get(d.messageId);
    if (row === null) return;
    if (row === undefined) {
      if (stored(d.messageId)) return;
      row = { id: d.messageId, sessionId, role: 'assistant', parts: [], ts: now, partial: true };
    }
    const parts = row.parts.slice();
    const last = parts.at(-1);
    if (last && last.type === d.kind) parts[parts.length - 1] = { ...last, text: last.text + d.text };
    else parts.push({ type: d.kind, text: d.text });
    const size = parts.reduce((n, p) => n + (p.type === 'text' || p.type === 'thinking' ? p.text.length : 0), 0);
    this.put(sessionId, d.messageId, size > PERF.livePartials.maxChars ? null : { ...row, parts });
  }

  drop(sessionId: string, messageId: string): void { this.chats.get(sessionId)?.delete(messageId); }

  clear(sessionId: string): void { this.chats.delete(sessionId); }

  /**
   * `page` (the newest history page, ascending) with the chat's unfinished rows in time order. `full`: older rows exist outside the page, so a
   * partial older than it takes the first row's time and stays after it (the oldest loaded row is the paging cursor).
   */
  merge(sessionId: string, page: readonly Message[], full: boolean): Message[] {
    const out = [...page];
    for (const row of this.chats.get(sessionId)?.values() ?? []) {
      if (!row || out.some((m) => m.id === row.id)) continue;
      const first = full ? page[0] : undefined;
      const ts = first && row.ts < first.ts ? first.ts : row.ts;
      let at = out.length;
      while (at > (first ? 1 : 0) && out[at - 1]!.ts > ts) at--;
      out.splice(at, 0, ts === row.ts ? row : { ...row, ts });
    }
    return out;
  }

  private put(sessionId: string, messageId: string, row: Message | null): void {
    let rows = this.chats.get(sessionId);
    if (!rows) this.chats.set(sessionId, (rows = new Map()));
    rows.set(messageId, row);
    if (rows.size > PERF.livePartials.perChat) rows.delete(rows.keys().next().value!);
  }
}
