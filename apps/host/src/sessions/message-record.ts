import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { SeenPrompt } from '@idx/adapter-claude';
import { MESSAGE_RECORD, SENDING } from '@idx/protocol/config';
import type { Message, UserInput } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

/**
 * ticket 1874: one identity and one stored record for a message on its way. The identity is the sender's `clientId`; the record is its row in
 * `outbox` (`accepted` before any wait, `queued` waiting, `handed` to the agent's driver, `returned` = ticket 1878: paused in the chat for the person). The row leaves
 * only when the message is stored as a chat message or when the person removes it. `sent_ids` (bounded) remembers
 * which message an id became, so a repeat of the same id never starts a second turn and every `message` row can carry it.
 */

/** One send in flight, carried through its own async chain (so a driver's `message` event is matched to the send that made it). */
interface Flight {
  sessionId: string;
  clientId?: string | undefined;
  /** The outbox row that holds the message until something else does. */
  rowId: string;
  /** True only while the driver's `send` runs. */
  open: boolean;
  /** The place in line of a returned message being sent again, kept if it comes back. */
  at?: number | undefined;
  /** The message this send became; set once. */
  messageId?: string | undefined;
  /** Queued messages the driver is withdrawing to push again under new ids (reorder, Send now on a queued one). */
  replacing?: Array<{ clientId: string; text: string }> | undefined;
}

export interface MessageRecordsDeps {
  db: Db;
  now: () => number;
  log: (message: string, err?: unknown) => void;
  /** Tell the windows a row is now paused (`returned`). */
  giveBack: (sessionId: string, rowId: string) => void;
  /** Tell the windows a paused row left: the person resumed it and a new row holds the message. */
  resumed: (sessionId: string, rowId: string) => void;
}

/**
 * ticket 1915: did the agent take this message? Decided by its identity (`id`), else by the same words in a row the CLI wrote after it was
 * handed over. A row answers one message (`used`), never one that is another message's (`owned`). `unsure` = the words are there but the row
 * does not say when: the caller keeps the message for the person.
 */
export function promptTaken(prompts: readonly SeenPrompt[], m: { id: string; text: string; at: number }, used: Set<SeenPrompt>, owned: (id: string) => boolean): { taken: 'yes'; prompt: SeenPrompt } | { taken: 'no' | 'unsure' } {
  const take = (prompt: SeenPrompt) => { used.add(prompt); return { taken: 'yes' as const, prompt }; };
  const byId = prompts.find((p) => p.id === m.id && !used.has(p));
  if (byId) return take(byId);
  const words = m.text.trim();
  if (words === '') return { taken: 'unsure' };
  // The CLI's row holds the hidden context first, then the words.
  const same = prompts.filter((p) => !used.has(p) && (p.text.trim() === words || p.text.trim().endsWith(`\n\n${words}`)) && !owned(p.id));
  const after = same.find((p) => p.ts >= m.at && p.ts > 0);
  if (after) return take(after);
  return { taken: same.some((p) => p.ts === 0) ? 'unsure' : 'no' };
}

const textOf = (parts: Message['parts']): string => parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');

export class MessageRecords {
  private readonly context = new AsyncLocalStorage<Flight>();
  private readonly flying = new Map<string, Promise<unknown>>();
  private readonly closed = new Set<number>();
  /** ticket 1915: rows a dead engine only wrote down (never handed to an agent), given back at start. */
  private readonly unsent = new Set<string>();
  private puts = 0;

  constructor(private readonly d: MessageRecordsDeps) {}

  /**
   * Runs one `session.send`. `record` false = a host-made message (a notice, a wake): as before, nothing is kept unless the agent is busy.
   * Otherwise the message is written down before `run` can wait for anything, and the same id again gets the first answer.
   * `replaces` are rows this send takes over (queued messages taken back to be sent again); `from` is the window's connection.
   */
  accept<R extends { messageId: string }>(
    sessionId: string, input: UserInput, o: { record: boolean; replaces?: readonly string[] | undefined; from?: number | undefined; text?: string | undefined }, run: () => Promise<R>,
  ): Promise<R> {
    if (!o.record) return this.context.exit(run);
    const clientId = input.clientId ?? randomUUID();
    const key = `${sessionId}\n${clientId}`;
    const flying = this.flying.get(key);
    if (flying) return flying as Promise<R>;
    // ticket 1878: a paused message is sent only when the person resumes it; any other repeat of its id is answered with the row, never sent.
    // ticket 1915: except one that never reached an agent because the engine died: its window sending it again runs it. (An `accepted` row
    // with nothing in flight can only be such a row.)
    const row = input.clientId === undefined ? undefined
      : this.d.db.prepare('SELECT id, state, created_at AS at FROM outbox WHERE session_id = ? AND client_id = ? LIMIT 1').get(sessionId, clientId) as { id: string; state: string; at: number } | undefined;
    const back = row && (row.state === 'accepted' || (row.state === 'returned' && (input.resume === true || this.unsent.has(row.id)))) ? row : undefined;
    const known = input.clientId === undefined || back ? undefined : this.messageFor(sessionId, clientId);
    if (known !== undefined) return Promise.resolve({ messageId: known } as R);
    const replaces = back ? [...(o.replaces ?? []), back.id] : o.replaces;
    const flight: Flight = { sessionId, clientId, rowId: randomUUID(), open: false, at: back?.at };
    this.d.db.transaction(() => {
      for (const id of replaces ?? []) this.drop(id);
      this.d.db.prepare(`INSERT INTO outbox (id, session_id, text, images, delivery, held_by, state, reason, created_at, client_id)
        VALUES (?, ?, ?, ?, ?, 'host', 'accepted', NULL, ?, ?)`).run(flight.rowId, sessionId, o.text ?? input.text, JSON.stringify(input.images ?? []), input.delivery === 'now' ? 'now' : 'queue', this.d.now(), clientId);
    })();
    if (back) this.d.resumed(sessionId, back.id);
    const done = this.context.run(flight, run).then(
      (r) => { this.settled(flight, r.messageId); return r; },
      (err: unknown) => {
        // The sender has the error and still has the text, unless its window is gone or the text was only in the queue.
        if (flight.messageId === undefined) {
          // ticket 1878: a Stop-and-send that fails has already stopped the reply: its words stay in the chat, paused.
          if (replaces !== undefined || input.delivery === 'redirect' || (o.from !== undefined && this.closed.has(o.from))) this.giveUp(flight, `Send failed: ${err instanceof Error ? err.message : String(err)}`);
          else this.drop(flight.rowId);
        }
        throw err;
      },
    ).finally(() => { this.flying.delete(key); });
    this.flying.set(key, done);
    return done;
  }

  /** The driver is given the message now: the row says so, and the first new user message it emits is this one. */
  async handOver<T>(run: () => Promise<T>): Promise<T> {
    const flight = this.context.getStore();
    if (!flight) return run();
    this.d.db.prepare("UPDATE outbox SET state = 'handed' WHERE id = ? AND state = 'accepted'").run(flight.rowId);
    flight.open = true;
    try { return await run(); } finally { flight.open = false; }
  }

  /**
   * A message IDX held is handed to the driver (its turn came). True = the driver took it (the row is gone, or the message is back with the
   * person). A throw puts the row back in the queue, for the caller to return with the rest.
   */
  async dispatch<T extends { messageId: string }>(sessionId: string, row: { id: string; clientId?: string | undefined }, run: () => Promise<T>): Promise<T> {
    if (!this.hand(row.id)) throw new Error('The queued message is gone');
    const flight: Flight = { sessionId, clientId: row.clientId, rowId: row.id, open: true };
    try {
      const sent = await this.context.run(flight, run);
      flight.open = false;
      this.settled(flight, sent.messageId);
      return sent;
    } catch (err) {
      flight.open = false;
      if (flight.messageId === undefined) this.d.db.prepare("UPDATE outbox SET state = 'queued' WHERE id = ? AND state = 'handed'").run(row.id);
      throw err;
    }
  }

  /** A queued row is being given to the agent or taken back to be sent again: nothing else may touch it meanwhile. */
  hand(rowId: string): boolean {
    return this.d.db.prepare("UPDATE outbox SET state = 'handed' WHERE id = ? AND state = 'queued'").run(rowId).changes > 0;
  }

  /** A driver's user message, stored or queued by `write`. Claims it for the send in progress when it is the new message of that send. */
  claim<T>(sessionId: string, message: { id: string; parts: Message['parts'] }, write: () => T, written: () => boolean = () => true): T {
    const flight = this.context.getStore();
    if (flight?.sessionId !== sessionId) return write();
    if (flight.replacing) {
      const text = textOf(message.parts);
      const at = flight.replacing.findIndex((r) => r.text === text);
      if (at < 0 || this.exists(message.id)) return write();
      const [was] = flight.replacing.splice(at, 1);
      return this.d.db.transaction(() => { this.remember(sessionId, was!.clientId, message.id); return write(); })();
    }
    if (!flight.open || !message.parts.some((p) => p.type === 'text' || p.type === 'image') || this.exists(message.id)) return write();
    return this.own(message.id, write, written);
  }

  /** The send in progress became `messageId` (held, typed into a terminal, or claimed above): its first row is replaced by what `write` stores. */
  own<T>(messageId: string, write: () => T, written: () => boolean = () => true): T {
    const flight = this.context.getStore();
    if (!flight || flight.messageId !== undefined) return write();
    return this.d.db.transaction(() => {
      if (flight.clientId !== undefined) this.remember(flight.sessionId, flight.clientId, messageId);
      const out = write();
      flight.messageId = messageId;
      if (written() && flight.rowId !== messageId) this.drop(flight.rowId);
      return out;
    })();
  }

  /** Runs a driver call that withdraws queued messages and pushes them again: their ids move to the new messages. */
  replacing<T>(sessionId: string, run: () => Promise<T>): Promise<T> {
    return this.context.run({ sessionId, rowId: '', open: false, replacing: [] }, run);
  }

  /** A driver removed a queued message; inside `replacing` it is remembered for the copy that follows. */
  removed(messageId: string): void {
    const replacing = this.context.getStore()?.replacing;
    if (!replacing) return;
    const row = this.d.db.prepare('SELECT client_id AS c, text FROM outbox WHERE id = ?').get(messageId) as { c: string | null; text: string } | undefined;
    if (row?.c) replacing.push({ clientId: row.c, text: row.text });
  }

  /** The driver's `send` returned. A message nothing stored or queued is not with the agent: it goes back to the person. */
  private settled(flight: Flight, messageId: string): void {
    if (flight.messageId !== undefined) return;
    this.context.run(flight, () => {
      if (this.exists(messageId)) this.own(messageId, () => undefined);
      else this.giveUp(flight, SENDING.returned.exited);
    });
  }

  private giveUp(flight: Flight, reason: string): void {
    const info = this.d.db.prepare("UPDATE outbox SET state = 'returned', reason = ? WHERE id = ? AND state IN ('accepted','handed','queued')").run(reason, flight.rowId);
    if (info.changes === 0) return;
    if (flight.at !== undefined) this.d.db.prepare('UPDATE outbox SET created_at = ? WHERE id = ?').run(flight.at, flight.rowId);
    if (flight.clientId !== undefined) this.remember(flight.sessionId, flight.clientId, flight.rowId);
    this.d.giveBack(flight.sessionId, flight.rowId);
  }

  /** True when this id is already a message, a waiting row, or what a sent id became. */
  exists(messageId: string): boolean {
    return this.d.db.prepare('SELECT 1 FROM messages WHERE id = @id UNION ALL SELECT 1 FROM outbox WHERE id = @id UNION ALL SELECT 1 FROM sent_ids WHERE message_id = @id LIMIT 1').get({ id: messageId }) !== undefined;
  }

  private messageFor(sessionId: string, clientId: string): string | undefined {
    const row = this.d.db.prepare('SELECT id FROM outbox WHERE session_id = ? AND client_id = ? LIMIT 1').get(sessionId, clientId) as { id: string } | undefined;
    if (row) return row.id;
    return (this.d.db.prepare('SELECT message_id AS id FROM sent_ids WHERE session_id = ? AND client_id = ?').get(sessionId, clientId) as { id: string } | undefined)?.id;
  }

  remember(sessionId: string, clientId: string, messageId: string): void {
    this.d.db.prepare('INSERT OR REPLACE INTO sent_ids (session_id, client_id, message_id, created_at) VALUES (?, ?, ?, ?)').run(sessionId, clientId, messageId, this.d.now());
    if (++this.puts % MESSAGE_RECORD.pruneEvery === 0) this.prune();
  }

  private prune(): void {
    this.d.db.prepare('DELETE FROM sent_ids WHERE rowid <= (SELECT MAX(rowid) FROM sent_ids) - ?').run(MESSAGE_RECORD.sentIdsKept);
  }

  drop(rowId: string): void {
    this.d.db.prepare('DELETE FROM outbox WHERE id = ?').run(rowId);
  }

  /** User rows with the sender's id on them, for the windows. */
  stamp(messages: readonly Message[]): Message[] {
    const users = messages.filter((m) => m.role === 'user' && m.clientId === undefined);
    if (users.length === 0) return messages as Message[];
    const rows = this.d.db.prepare(`SELECT message_id AS m, client_id AS c FROM sent_ids WHERE message_id IN (${users.map(() => '?').join(',')})`).all(...users.map((m) => m.id)) as Array<{ m: string; c: string }>;
    if (rows.length === 0) return messages as Message[];
    const ids = new Map(rows.map((r) => [r.m, r.c]));
    return messages.map((m) => { const c = ids.get(m.id); return c === undefined ? m : { ...m, clientId: c }; });
  }

  /**
   * Host start: rows a dead host left behind. For a `handed` one a stored message (by id, or the same words from that time) or a row of the CLI's
   * own transcript written after it (see `promptTaken`) means it arrived. Anything else goes back to the person, and is only sent again by their Resume or (never handed) their
   * window's resend.
   */
  async settleDead(transcript: (sessionId: string) => Promise<readonly SeenPrompt[] | null>): Promise<void> {
    this.prune();
    const used = new Set<SeenPrompt>();
    const reads = new Map<string, readonly SeenPrompt[]>();
    const rows = this.d.db.prepare("SELECT id, session_id AS s, text, created_at AS at, client_id AS c, state FROM outbox WHERE state IN ('accepted','handed') ORDER BY created_at, rowid").all() as Array<{ id: string; s: string; text: string; at: number; c: string | null; state: string }>;
    // Never handed over, so it cannot have arrived: no look-up by words, which could match an earlier message. Before any wait.
    for (const row of rows.filter((r) => r.state === 'accepted' && !this.flying.has(`${r.s}\n${r.c}`))) {
      this.unsent.add(row.id);
      this.giveUp({ sessionId: row.s, clientId: row.c ?? undefined, rowId: row.id, open: false }, SENDING.returned.restart);
    }
    for (const row of rows.filter((r) => r.state === 'handed')) {
      if (this.flying.has(`${row.s}\n${row.c}`)) continue;
      const finish = (messageId: string): void => { if (row.c) this.remember(row.s, row.c, messageId); this.drop(row.id); };
      const same = (m: Message): boolean => m.role === 'user' && m.queued !== true && m.ts >= row.at && textOf(m.parts).trim() === row.text.trim();
      const became = row.c ? (this.d.db.prepare('SELECT s.message_id AS id FROM sent_ids s JOIN messages m ON m.id = s.message_id WHERE s.session_id = ? AND s.client_id = ?').get(row.s, row.c) as { id: string } | undefined)?.id : undefined;
      if (became !== undefined) { this.drop(row.id); continue; }
      const stored = (this.d.db.prepare(`SELECT id, parts, ts FROM messages WHERE session_id = ? AND role = 'user' AND ts >= ? AND id NOT IN (SELECT message_id FROM sent_ids WHERE session_id = ?)
        ORDER BY ts`).all(row.s, row.at, row.s) as Array<{ id: string; parts: string; ts: number }>)
        .find((m) => { try { return same({ role: 'user', ts: m.ts, parts: JSON.parse(m.parts) as Message['parts'] } as Message); } catch { return false; } });
      if (stored) { finish(stored.id); continue; }
      // One read per chat, so one transcript row is never counted for two messages.
      let read = reads.get(row.s);
      if (!read) {
        try { read = await transcript(row.s) ?? []; } catch (err) { this.d.log(`session ${row.s}: transcript not readable for a message left in flight`, err); read = []; }
        reads.set(row.s, read);
      }
      const found = promptTaken(read, { id: row.id, text: row.text, at: row.at }, used, (id) => this.exists(id));
      if (found.taken === 'yes') { finish(found.prompt.id); continue; }
      this.giveUp({ sessionId: row.s, clientId: row.c ?? undefined, rowId: row.id, open: false }, found.taken === 'unsure' ? SENDING.returned.unsure : SENDING.returned.restart);
    }
  }

  /** A window's connection closed: a send of its that fails from now on keeps the text. */
  clientClosed(from: number): void {
    this.closed.add(from);
  }
}
