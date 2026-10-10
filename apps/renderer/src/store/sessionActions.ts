import { useMemo } from 'react';
import type { AttachmentRef, HostClient, Session } from '../host/rpc';
import { toast } from '../ui/Toast';
import type { Actions } from './actions';
import { useActions, useClient, useIdxStore } from './context';
import type { IdxStore } from './store';

/**
 * Session-level actions shared by the session header, the transcript's answer row and the
 * sidebar/strip menus. Kept apart from `actions.ts` so either branch can add callers without touching
 * the other's code.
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

/** The host persists pins (`session.setPinned`); kept as a flag so callers need not change. */
export const PIN_AVAILABLE = true;

export interface SessionActions {
  renameSession(sessionId: string, title: string): Promise<Session | null>;
  /** Whole-session fork (the host cannot fork at a message yet); the fork opens in place. */
  forkSession(sessionId: string): Promise<Session | null>;
  /** Hides the session at once with an Undo toast; the host archive waits out the Undo window. */
  archiveSession(sessionId: string): Promise<Session | null>;
  pinSession(sessionId: string, pinned: boolean): Promise<Session | null>;
  /** Sends the user prompt `promptId` again, text and images, as a new turn. */
  retryPrompt(sessionId: string, promptId: string): Promise<boolean>;
}

type Delegates = Pick<Actions, 'renameSession' | 'forkSession' | 'archiveSession' | 'setPinned'>;

/**
 * One implementation per action: rename / fork / archive / pin live in `actions.ts` (typed RpcMap,
 * optimistic with rollback, archive-with-Undo); this facade only adapts them for the header and
 * answer row, and adds retry.
 */
export function createSessionActions(client: HostClient, store: IdxStore, actions: Delegates): SessionActions {
  const { getState: get } = store;
  const current = (id: string): Session | null => get().sessions[id] ?? null;

  return {
    async renameSession(sessionId, title) {
      await actions.renameSession(sessionId, title);
      return current(sessionId);
    },
    forkSession: (sessionId) => actions.forkSession(sessionId),
    async archiveSession(sessionId) {
      actions.archiveSession(sessionId);
      return current(sessionId);
    },
    async pinSession(sessionId, pinned) {
      await actions.setPinned(sessionId, pinned);
      return current(sessionId);
    },
    async retryPrompt(sessionId, promptId) {
      if (get().sessions[sessionId]?.status === 'working') return false;
      const prompt = get().messages[sessionId]?.find((m) => m.id === promptId && m.role === 'user');
      if (!prompt) return false;
      const text = prompt.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
      const attachments: AttachmentRef[] = prompt.parts.flatMap((p) => (p.type === 'image' ? [{ path: p.path, kind: 'image' as const }] : []));
      return client.call('session.send', { sessionId, text, attachments }).then(() => true, (e: unknown) => {
        toast({ title: "Couldn't retry", description: e instanceof Error ? e.message : String(e), tone: 'error' });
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
