import { create } from 'zustand';
import type { Connection } from '@idx/phone-core';
import type { PrCheck, PrInfo } from '@idx/protocol/schemas';

/**
 * IDX-1166 (lane F): a chat's pull request on the iPhone app, the same reading as the phone web app. The Mac polls `gh` and pushes a `pr` event; the
 * app never polls. A chat that is opened asks once (`pr.checks`, then `pr.status`); after that only the event moves it. A Mac without the feature
 * answers "not supported" and the chat simply shows no pull request.
 */
export interface PrState { pr: PrInfo | null; checks: readonly PrCheck[]; loaded: boolean; unavailable?: string | undefined }

export const usePrs = create<{ byChat: Record<string, PrState>; fixSentAt: Record<string, number> }>(() => ({ byChat: {}, fixSentAt: {} }));

export const putPr = (sessionId: string, v: PrState): void => usePrs.setState((x) => ({ byChat: { ...x.byChat, [sessionId]: v } }));
export const markFixSent = (sessionId: string, at = Date.now()): void => usePrs.setState((x) => ({ fixSentAt: { ...x.fixSentAt, [sessionId]: at } }));

/** Reads one chat's pull request from the Mac (never throws). */
export async function loadPr(conn: Connection, sessionId: string): Promise<void> {
  try {
    const r = await conn.call('pr.checks', { sessionId });
    if (r) { putPr(sessionId, { pr: r.pr, checks: r.checks, loaded: true, unavailable: r.unavailable }); return; }
    const pr = await conn.call('pr.status', { sessionId }).catch(() => null);
    if (usePrs.getState().byChat[sessionId]?.loaded !== true) putPr(sessionId, { pr, checks: [], loaded: true });
  } catch {
    if (usePrs.getState().byChat[sessionId]?.loaded !== true) putPr(sessionId, { pr: null, checks: [], loaded: true });
  }
}

const NONE: PrState = { pr: null, checks: [], loaded: false };
/** What the Mac has said about this chat's pull request (nothing until it has). Opening a chat calls `loadPr`; lists only read. */
export const usePr = (sessionId: string | null): PrState => usePrs((x) => (sessionId ? x.byChat[sessionId] : undefined)) ?? NONE;
