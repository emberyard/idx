import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';

/**
 * IDX-1185 PH-01: a low-risk Allow that has been pressed, keyed by request id.
 * The timer lives in this store, not in a screen. Leaving the chat does not cancel it and does not send it.
 * Nothing here is written to disk. `dropAll` (closing the web page, or losing the Mac there) sends nothing, so the request is still
 * waiting. The iPhone app calls `flush` when it leaves the screen instead: iOS stops its timers there, so an armed Allow goes at once.
 * A send happens only after `pressAllow` or `pressAllowAll`, once, for that request id.
 */

export interface ArmedAllow {
  requestId: string;
  sessionId: string;
  deadline: number;
  /** Set when this Allow is part of one "Allow all low risk" undo. */
  batchId: string | null;
}

export interface AllowSend {
  requestId: string;
  sessionId: string;
}

export interface PendingAllows {
  /** Arm one request. False when it is already armed, or the store is closed. Does not send. */
  pressAllow(requestId: string, sessionId: string): boolean;
  /**
   * Arm every listed low-risk request under one undo window.
   * Ids already armed are left as they are and are not in the new batch.
   * Returns the batch id, or null when nothing new was armed.
   */
  pressAllowAll(items: readonly AllowSend[]): string | null;
  /** Cancel one request. A batch undo cancels every request in that batch. Nothing is sent. */
  undo(requestId: string): 'undone' | 'none';
  /**
   * Deny during the undo window. Cancels the pending Allow so it is never sent, then the caller sends Deny once.
   * The last decision wins: a later timer cannot also send Allow.
   */
  deny(requestId: string): 'undone' | 'none';
  undoBatch(batchId: string): 'undone' | 'none';
  /** Send one armed request now. A batch sends only this id. False when it was not armed. */
  runNow(requestId: string): boolean;
  /** Send every request still armed in the batch. */
  runNowBatch(batchId: string): boolean;
  /** Ticket 1899: the app leaves the screen: its timers stop, so everything still armed is sent now. The Undo ends with it. */
  flush(): void;
  /** The Mac went away, or the app is closing. Drop every armed Allow. Send nothing. */
  dropAll(): void;
  /** Same as `dropAll`, and refuse any later press. */
  close(): void;
  list(): readonly ArmedAllow[];
  secondsLeft(requestId: string, now?: number): number;
}

export function createPendingAllows(send: (item: AllowSend) => void, undoMs: number = APPROVAL_FLOW.undoMs): PendingAllows {
  const open = new Map<string, { row: ArmedAllow; timer: ReturnType<typeof setTimeout> }>();
  let closed = false;
  let batchSeq = 0;

  const clearTimer = (id: string): void => {
    const row = open.get(id);
    if (!row) return;
    clearTimeout(row.timer);
    open.delete(id);
  };

  const fire = (id: string): void => {
    const row = open.get(id);
    if (!row || closed) return;
    const item = { requestId: row.row.requestId, sessionId: row.row.sessionId };
    clearTimeout(row.timer);
    open.delete(id);
    send(item);
  };

  const arm = (item: AllowSend, batchId: string | null, ms: number): boolean => {
    if (closed || open.has(item.requestId) || item.requestId === '' || item.sessionId === '') return false;
    const deadline = Date.now() + ms;
    const timer = setTimeout(() => fire(item.requestId), ms);
    open.set(item.requestId, { row: { requestId: item.requestId, sessionId: item.sessionId, deadline, batchId }, timer });
    return true;
  };

  return {
    pressAllow(requestId, sessionId) {
      return arm({ requestId, sessionId }, null, undoMs);
    },
    pressAllowAll(items) {
      const fresh = items.filter((item) => !closed && !open.has(item.requestId) && item.requestId !== '' && item.sessionId !== '');
      if (fresh.length === 0) return null;
      const batchId = `batch-${++batchSeq}`;
      for (const item of fresh) arm(item, batchId, undoMs);
      return open.size > 0 && fresh.some((item) => open.get(item.requestId)?.row.batchId === batchId) ? batchId : null;
    },
    undo(requestId) {
      const row = open.get(requestId);
      if (!row) return 'none';
      if (row.row.batchId) return this.undoBatch(row.row.batchId);
      clearTimer(requestId);
      return 'undone';
    },
    deny(requestId) {
      return this.undo(requestId);
    },
    undoBatch(batchId) {
      const ids = [...open.values()].filter((row) => row.row.batchId === batchId).map((row) => row.row.requestId);
      if (ids.length === 0) return 'none';
      for (const id of ids) clearTimer(id);
      return 'undone';
    },
    runNow(requestId) {
      if (!open.has(requestId) || closed) return false;
      fire(requestId);
      return true;
    },
    runNowBatch(batchId) {
      const ids = [...open.values()].filter((row) => row.row.batchId === batchId).map((row) => row.row.requestId);
      if (ids.length === 0 || closed) return false;
      for (const id of ids) fire(id);
      return true;
    },
    flush() {
      for (const id of [...open.keys()]) fire(id);
    },
    dropAll() {
      for (const id of [...open.keys()]) clearTimer(id);
    },
    close() {
      closed = true;
      this.dropAll();
    },
    list() {
      return [...open.values()].map((row) => row.row);
    },
    secondsLeft(requestId, now = Date.now()) {
      const row = open.get(requestId);
      if (!row) return 0;
      return Math.max(0, Math.ceil((row.row.deadline - now) / 1000));
    },
  };
}

/**
 * Ticket 1899: what became of one try. `done`: the Mac took it. `gone`: the Mac has nothing waiting under that id. `refused`: the Mac, or
 * the check just before sending, said no. `away`: the Mac could not be reached and nothing was sent. `unsure`: it was sent and the
 * connection was cut before the reply, so the Mac may or may not have it.
 */
export type AnswerOutcome = 'done' | 'gone' | 'refused' | 'away' | 'unsure';

export interface HeldAnswer {
  /** What it answers: a request id, or a chat for an action on the chat itself. One answer per key; a newer one replaces it. */
  key: string;
  chatId: string;
  /** Allow, deny, ... Two with the same key and word are the same answer. */
  say: string;
  /**
   * One try. It asks the Mac what is waiting now, then sends. `wanted()` is read between the two: false = the person took it back, or
   * changed their mind. `again` = not the first try.
   */
  run: (wanted: () => boolean, again: boolean) => Promise<AnswerOutcome>;
  /** It will not go. `said` = the answer this phone already gave to the same request, if any. */
  failed?: ((why: 'gone' | 'refused', said: string | undefined) => void) | undefined;
}

export interface AnswerQueue {
  /** Tries now. When the Mac cannot be reached it is kept and tried again at each `linkBack`, until the Mac has said something. */
  send(item: HeldAnswer): void;
  /** Connected to the Mac again (a new socket, or the same one proven alive after a wake). */
  linkBack(): void;
  /** Taken back: it is not tried again, and a try that has not sent yet sends nothing. `keep` = leave it when it says this. */
  drop(key: string, keep?: string): void;
  dropAll(): void;
  /** Kept because the Mac could not be reached, and certainly not sent yet. */
  list(): readonly HeldAnswer[];
  /** An answer under this key is on its way, or kept. */
  has(key: string): boolean;
  /** Something for this chat is on its way, or kept. */
  answering(chatId: string): boolean;
  /** Every chat with something on its way, or kept. */
  chats(): string[];
}

/** While connected, a try with no reply is repeated this often and this many times before it is called a failure. */
const NO_REPLY = { everyMs: 1000, tries: 3 } as const;

/**
 * Ticket 1899: answers on their way to the Mac. The Mac resolves a request once and refuses every later answer to the same id, so repeating
 * a try can never answer twice, and an answer to a request that is no longer waiting does nothing. The queue itself is in memory; the app
 * writes its answers down and puts them back after a restart (ticket 1920).
 */
export function createAnswerQueue(o: { online: () => boolean; changed?: () => void }): AnswerQueue {
  interface Row { item: HeldAnswer; tries: number; busy: boolean; unsure: boolean; timer: ReturnType<typeof setTimeout> | null }
  const open = new Map<string, Row>();
  /** What the Mac took from this phone, so the same answer found "gone" later is not called a failure. */
  const took = new Map<string, string>();
  let links = 0;
  const changed = (): void => o.changed?.();

  const close = (row: Row): void => {
    if (row.timer) clearTimeout(row.timer);
    row.timer = null;
    if (open.get(row.item.key) === row) open.delete(row.item.key);
  };

  const attempt = async (row: Row): Promise<void> => {
    if (row.timer) clearTimeout(row.timer);
    row.timer = null;
    const { item } = row;
    const wanted = (): boolean => open.get(item.key) === row;
    const link = links;
    row.busy = true;
    row.tries += 1;
    let out: AnswerOutcome;
    try { out = await item.run(wanted, row.tries > 1); } catch { out = 'refused'; }
    row.busy = false;
    if (out === 'unsure') row.unsure = true;
    // An earlier try was cut after it was sent, and the request is no longer waiting: it arrived (or was answered on the Mac meanwhile).
    const arrived = out === 'done' || (out === 'gone' && (row.unsure || took.get(item.key) === item.say));
    if (arrived) took.set(item.key, item.say);
    if (!wanted()) return;
    if (arrived) { close(row); changed(); return; }
    if (out === 'gone' || out === 'refused') { close(row); item.failed?.(out, took.get(item.key)); changed(); return; }
    // No reply. The link came back while this try was dying: now. Still connected: a little later. Otherwise the next `linkBack`.
    if (links !== link) { row.tries = 1; void attempt(row); return; }
    if (o.online()) {
      if (row.tries >= NO_REPLY.tries) { close(row); item.failed?.('refused', took.get(item.key)); changed(); return; }
      row.timer = setTimeout(() => { void attempt(row); }, NO_REPLY.everyMs);
    }
    changed();
  };

  return {
    send(item) {
      const cur = open.get(item.key);
      if (cur?.item.say === item.say) return; // the same answer is already on its way
      if (cur) close(cur);
      const row: Row = { item, tries: 0, busy: false, unsure: false, timer: null };
      open.set(item.key, row);
      void attempt(row);
    },
    linkBack() {
      links += 1;
      for (const row of [...open.values()]) if (!row.busy) { row.tries = 1; void attempt(row); }
    },
    drop(key, keep) {
      const row = open.get(key);
      if (row && row.item.say !== keep) { close(row); changed(); }
    },
    dropAll() {
      for (const row of [...open.values()]) close(row);
      took.clear();
      changed();
    },
    has: (key) => open.has(key),
    list: () => [...open.values()].filter((row) => !row.busy && !row.unsure).map((row) => row.item),
    answering: (chatId) => [...open.values()].some((row) => row.item.chatId === chatId),
    chats: () => [...open.values()].map((row) => row.item.chatId),
  };
}
