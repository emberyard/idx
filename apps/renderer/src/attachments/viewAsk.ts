import { VIEWER } from '@idx/protocol/config-viewer';
import { useEffect } from 'react';
import { basename } from '../lib/fileUrl';
import { noMessageBoxReason } from '../chat/chatTerminalTab';
import { kindFor } from '../composer/attachments';
import { useIdxStore } from '../store/context';
import { myViews, poppedSession, selectActiveSessionId } from '../store/selectors';
import type { IdxState } from '../store/store';
import { addTextToDraft, addToDraft } from './draftInsert';

/**
 * ticket 1962: a popped-out file or changes window has no message box. What is asked there goes to the chat it was opened from, in the window
 * that holds that chat: it only fills the box (nothing is sent, nothing comes forward). Windows of one app talk over a BroadcastChannel.
 */
const CHANNEL = 'idx:view-ask';

export interface ViewAsk { projectId: string; sessionId: string; text?: string; paths?: string[] }
type Wire = { type: 'ask'; id: string; ask: ViewAsk } | { type: 'taken'; id: string; why: string | null };

/** The chat a popped-out window's ask belongs to; null in every window that has its own message box. */
export function viewOwner(s: IdxState): { projectId: string; sessionId: string } | null {
  if (s.windowKind !== 'view') return null;
  const v = myViews(s)[0];
  return v && v.kind !== 'session' && v.ref.sessionId ? { projectId: v.projectId, sessionId: v.ref.sessionId } : null;
}

/** Null when the chat's box took it, else why not (no window holds the chat, or it shows no message box), so the caller can keep the words. */
export function askOwner(ask: ViewAsk): Promise<string | null> {
  if (typeof BroadcastChannel === 'undefined') return Promise.resolve(VIEWER.copy.askNoChat);
  return new Promise((resolve) => {
    const channel = new BroadcastChannel(CHANNEL);
    const id = crypto.randomUUID();
    const done = (why: string | null): void => { window.clearTimeout(timer); channel.close(); resolve(why); };
    const timer = window.setTimeout(() => done(VIEWER.copy.askNoChat), VIEWER.askWaitMs);
    channel.onmessage = (e: MessageEvent<Wire>) => { if (e.data.type === 'taken' && e.data.id === id) done(e.data.why); };
    channel.postMessage({ type: 'ask', id, ask } satisfies Wire);
  });
}

/** Is this the one window that shows the chat: its own popped-out window, or the project window while it is not popped out. */
function holds(s: IdxState, a: ViewAsk): boolean {
  if (s.windowKind === 'view') return myViews(s)[0]?.kind === 'session' && selectActiveSessionId(s) === a.sessionId;
  return s.windowProjectIds.includes(a.projectId) && !poppedSession(s, a.projectId, a.sessionId);
}

/** Renders nothing. */
export function ViewAskEngine(): null {
  const store = useIdxStore();
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return undefined;
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (e: MessageEvent<Wire>) => {
      if (e.data.type !== 'ask' || !holds(store.getState(), e.data.ask)) return;
      const { projectId, sessionId, text, paths } = e.data.ask;
      // Only this window knows whether the chat has a box: its terminal tabs are here, not in the window that asks.
      const why = noMessageBoxReason(store.getState(), projectId, sessionId);
      if (!why && paths) addToDraft(sessionId, paths.map((p) => ({ kind: kindFor(p, ''), path: p, name: basename(p) })));
      if (!why && text) addTextToDraft(store, sessionId, text);
      channel.postMessage({ type: 'taken', id: e.data.id, why } satisfies Wire);
    };
    return () => channel.close();
  }, [store]);
  return null;
}
