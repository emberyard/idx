import { INTERRUPT, LIMIT_CARD } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';

/** One chat armed to send a single Continue when its limit resets. Not saved: a closed app has none. */
export interface ResumeAtResetItem { sessionId: string; at: number }

export interface ResumeAtResetDeps {
  now: () => number;
  /** Sends the one resume line. A failure is logged and not tried again. */
  send: (sessionId: string, text: string) => Promise<unknown>;
  log: (message: string) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

/**
 * Ticket 800: one Continue at the reset time, only after the person ticks the box on that chat.
 * The timer lives in this process. Nothing is written down, so a closed app does not continue the chat.
 */
export function createResumeAtReset(d: ResumeAtResetDeps) {
  const setTimer = d.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = d.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const pending = new Map<string, { at: number; timer: unknown }>();
  const drop = (sessionId: string): void => {
    const row = pending.get(sessionId);
    if (!row) return;
    clearTimer(row.timer);
    pending.delete(sessionId);
  };
  const fire = (sessionId: string): void => {
    if (!pending.delete(sessionId)) return;
    void d.send(sessionId, INTERRUPT.continuePrompt).catch(() => { d.log('resume at reset: the message was not sent'); });
  };
  return {
    list(): ResumeAtResetItem[] {
      return [...pending.entries()].map(([sessionId, row]) => ({ sessionId, at: row.at })).sort((a, b) => a.at - b.at || a.sessionId.localeCompare(b.sessionId));
    },
    arm(sessionId: string, at: number): ResumeAtResetItem {
      const wait = at - d.now();
      if (!Number.isFinite(wait) || wait <= 0 || wait > LIMIT_CARD.resume.maxAheadMs) throw new RpcError(RpcErrorCode.InvalidParams, 'That reset time cannot be used');
      if (!pending.has(sessionId) && pending.size >= LIMIT_CARD.resume.maxPending) throw new RpcError(RpcErrorCode.Conflict, 'Too many chats set to continue');
      drop(sessionId);
      pending.set(sessionId, { at, timer: setTimer(() => fire(sessionId), wait) });
      return { sessionId, at };
    },
    clear(sessionId: string): void { drop(sessionId); },
    /** Tests and shutdown: no timer left running. */
    stop(): void { for (const id of [...pending.keys()]) drop(id); },
  };
}

export type ResumeAtReset = ReturnType<typeof createResumeAtReset>;
