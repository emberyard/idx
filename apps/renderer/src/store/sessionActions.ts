import { useMemo } from 'react';
import { untypedClient } from '../host/client';
import type { AttachmentRef, HostClient, Session } from '../host/rpc';
import { toast } from '../ui/Toast';
import type { Actions } from './actions';
import { useActions, useClient, useIdxStore } from './context';
import { selectActiveSessionId } from './selectors';
import type { IdxStore } from './store';

/**
 * Session-level actions shared by the session header, the transcript's answer row and the
 * sidebar/strip menus. Kept apart from `actions.ts` so either branch can add callers without touching
 * the other's code.
 *
 * `session.rename` / `session.fork` / `session.archive` are protocol methods the renderer's `RpcMap`
 * does not name yet, so they go through `untypedClient` (wire names and params, protocol-typed).
 */

/**
 * Stable ids for every session action. Ids that have a key share it with the shortcut table
 * (`SHORTCUTS` in config: session.rename, session.fork, answer.copy, session.copyTranscript,
 * transcript.jumpLatest); the rest are menu/palette-only for now.
 */
export const SESSION_ACTIONS = [
  { id: 'session.rename', label: 'Rename session' },
  { id: 'session.pin', label: 'Pin session' },
  { id: 'session.fork', label: 'Fork session' },
  { id: 'session.archive', label: 'Archive session' },
  { id: 'session.copyTranscript', label: 'Copy transcript as Markdown' },
  { id: 'session.openInTerminal', label: 'Open session in terminal' },
  { id: 'session.revealFolder', label: 'Reveal project folder in Finder' },
  { id: 'answer.copy', label: 'Copy answer as Markdown' },
  { id: 'answer.retry', label: 'Retry the last prompt' },
  { id: 'answer.fork', label: 'Fork from this answer' },
  { id: 'transcript.jumpLatest', label: 'Jump to the latest message' },
] as const;
export type SessionActionId = (typeof SESSION_ACTIONS)[number]['id'];

/** The host has no pin method yet (the field exists on Session). The UI shows Pin disabled until it does. */
export const PIN_AVAILABLE = false;

export interface SessionActions {
  renameSession(sessionId: string, title: string): Promise<Session | null>;
  /** Whole-session fork (the host cannot fork at a message yet); the fork opens in place. */
  forkSession(sessionId: string): Promise<Session | null>;
  /** Hides the session; the active view moves off it. */
  archiveSession(sessionId: string): Promise<Session | null>;
  pinSession(sessionId: string, pinned: boolean): Promise<Session | null>;
  /** Sends the user prompt `promptId` again, text and images, as a new turn. */
  retryPrompt(sessionId: string, promptId: string): Promise<boolean>;
}

export function createSessionActions(client: HostClient, store: IdxStore, actions: Pick<Actions, 'selectSession'>): SessionActions {
  const wire = untypedClient(client);
  const { getState: get, setState: set } = store;
  const fail = (title: string) => (e: unknown) => {
    toast({ title, description: e instanceof Error ? e.message : String(e), tone: 'error' });
    return null;
  };
  const put = (session: Session | null | undefined): Session | null => {
    if (!session) return null;
    set((s) => ({ sessions: { ...s.sessions, [session.id]: session } }));
    return session;
  };

  return {
    async renameSession(sessionId, title) {
      const next = title.trim();
      const current = get().sessions[sessionId];
      if (!next || next === current?.title) return current ?? null;
      // Optimistic: the header shows the new title at once and rolls back on failure.
      if (current) set((s) => ({ sessions: { ...s.sessions, [sessionId]: { ...current, title: next } } }));
      return wire.call('session.rename', { id: sessionId, title: next }).then(put, (e: unknown) => {
        if (current) set((s) => ({ sessions: { ...s.sessions, [sessionId]: current } }));
        return fail("Couldn't rename the session")(e);
      });
    },
    async forkSession(sessionId) {
      const fork = await wire.call('session.fork', { id: sessionId }).then(put, fail("Couldn't fork the session"));
      if (fork) {
        actions.selectSession(fork.projectId, fork.id);
        toast({ title: `Forked into “${fork.title}”`, tone: 'success' });
      }
      return fork;
    },
    async archiveSession(sessionId) {
      const done = await wire.call('session.archive', { id: sessionId }).then(put, fail("Couldn't archive the session"));
      if (done && selectActiveSessionId(get()) === sessionId) actions.selectSession(done.projectId, null);
      if (done) toast({ title: 'Session archived' });
      return done;
    },
    async pinSession() {
      if (!PIN_AVAILABLE) toast({ title: 'Pinning is not available yet', description: 'The host has no pin method.', tone: 'warning' });
      return null;
    },
    async retryPrompt(sessionId, promptId) {
      if (get().sessions[sessionId]?.status === 'working') return false;
      const prompt = get().messages[sessionId]?.find((m) => m.id === promptId && m.role === 'user');
      if (!prompt) return false;
      const text = prompt.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
      const attachments: AttachmentRef[] = prompt.parts.flatMap((p) => (p.type === 'image' ? [{ path: p.path, kind: 'image' as const }] : []));
      return client.call('session.send', { sessionId, text, attachments }).then(() => true, (e: unknown) => {
        fail("Couldn't retry")(e);
        return false;
      });
    },
  };
}

export function useSessionActions(): SessionActions {
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  return useMemo(() => createSessionActions(client, store, actions), [client, store, actions]);
}
