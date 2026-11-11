import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';

/**
 * IDX-1185 PH-01: a low-risk Allow that has been pressed, keyed by request id.
 * The timer lives in this store, not in a screen. Leaving the chat does not cancel it and does not send it.
 * Nothing here is written to disk. Closing the app, or losing the Mac, drops every armed Allow and sends nothing,
 * so the request is still waiting when the app comes back.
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
