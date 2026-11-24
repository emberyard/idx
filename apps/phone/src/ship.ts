import { useEffect } from 'react';
import { create } from 'zustand';
import type { PrCheck, PrInfo } from '@idx/protocol/schemas';
import type { Connection } from './connection';

/**
 * IDX-1166 (lane F): a chat's pull request and its checks on the phone. The Mac polls `gh` and pushes a `pr` event; the phone never polls.
 * A chat that is opened asks once (`pr.checks`, then `pr.status`), after that only the event moves it. A Mac that does not have the feature
 * (the shared compat check) answers "not supported" and the chat simply shows no pull request.
 */
export interface PrState { pr: PrInfo | null; checks: readonly PrCheck[]; loaded: boolean; /** Why the Mac stopped reading the checks. */ unavailable?: string | undefined }

export const usePrs = create<{ byChat: Record<string, PrState>; fixSentAt: Record<string, number> }>(() => ({ byChat: {}, fixSentAt: {} }));

/** Each `putPr` and each `loadPr` takes a ticket. A slower read must not overwrite a push, or a newer read, that landed while it waited. */
const prRead = new Map<string, number>();

export function putPr(sessionId: string, v: PrState): void {
  prRead.set(sessionId, (prRead.get(sessionId) ?? 0) + 1);
  usePrs.setState((s) => ({ byChat: { ...s.byChat, [sessionId]: v } }));
}
export const markFixSent = (sessionId: string, at = Date.now()): void => usePrs.setState((s) => ({ fixSentAt: { ...s.fixSentAt, [sessionId]: at } }));

/** Reads one chat's pull request from the Mac (never throws). */
export async function loadPr(conn: Connection, sessionId: string): Promise<void> {
  const mine = (prRead.get(sessionId) ?? 0) + 1;
  prRead.set(sessionId, mine);
  const current = (): boolean => prRead.get(sessionId) === mine;
  try {
    const r = await conn.call('pr.checks', { sessionId });
    if (!current()) return;
    if (r) { putPr(sessionId, { pr: r.pr, checks: r.checks, loaded: true, unavailable: r.unavailable }); return; }
    const pr = await conn.call('pr.status', { sessionId }).catch(() => null);
    if (!current() || usePrs.getState().byChat[sessionId]?.loaded === true) return;
    putPr(sessionId, { pr, checks: [], loaded: true });
  } catch {
    if (!current() || usePrs.getState().byChat[sessionId]?.loaded === true) return;
    putPr(sessionId, { pr: null, checks: [], loaded: true });
  }
}

const NONE: PrState = { pr: null, checks: [], loaded: false };

/** A chat's pull request. `ask` reads it from the Mac once when the chat opens; rows in lists pass `false` and show only what the event brought. */
export function usePr(conn: Connection | null, sessionId: string | null, ask: boolean, rerunKey = ''): PrState {
  const state = usePrs((s) => (sessionId ? s.byChat[sessionId] : undefined)) ?? NONE;
  useEffect(() => {
    if (conn && sessionId && ask) void loadPr(conn, sessionId);
  }, [conn, sessionId, ask, rerunKey]);
  return state;
}
