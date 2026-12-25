import { MCP, INTERRUPT, RESTART_RESUME } from '#config';
import { useMemo } from 'react';
import { retryCheck } from '../chat/RetryAsk';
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
  { id: 'session.rename', label: 'Rename chat' },
  { id: 'session.pin', label: 'Pin chat' },
  { id: 'session.fork', label: 'Fork chat' },
  { id: 'session.archive', label: 'Archive chat' },
  { id: 'session.copyTranscript', label: 'Copy transcript as Markdown' },
  { id: 'session.openInTerminal', label: 'Open chat in terminal' },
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
  /**
   * ticket 221 / ticket 665: stop the running turn of `sessionId` (only ever after "Stop this turn?" was confirmed, or the single-Esc setting).
   * A stop is a real stop: messages queued meanwhile come back into that chat's message box instead of running next.
   */
  stopTurn(sessionId: string): Promise<void>;
  /**
   * ticket 665: Esc with messages queued: they are sent now, in order and each as its own message (ticket 1626), in place of the running turn (a redirect, not a
   * stop). Resolves to how many were sent (0 = nothing was waiting any more).
   */
  sendQueuedNow(sessionId: string): Promise<number>;
  /** ticket 221: after a stop, carry on in the same session with a plain "Continue". */
  continueTurn(sessionId: string): Promise<boolean>;
  /** ticket 422: Continue on a chat "Interrupted by restart": the host sends the restart note once. */
  continueAfterRestart(sessionId: string): Promise<boolean>;
  dismissRestart(sessionId: string): Promise<void>;
}

/** Ticket 1774: the chats with a Retry on its way to the host, per store (every Retry button of a window shares it). */
const retrying = new WeakMap<IdxStore, Set<string>>();

/** ticket 2014: ends the wait each chat's Stop press started. */
const stopWaits = new Map<string, () => void>();

type Delegates = Pick<Actions, 'renameSession' | 'forkSession' | 'archiveSession' | 'setPinned' | 'withdrawQueued'>;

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
      // Ticket 1797: a message still in the queue was never read; sending it again would make a second copy (the Stop hands queued ones back).
      if (!prompt || prompt.queued === true) return false;
      const text = prompt.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
      // Ticket 1774: one resend per click burst. A Retry already on its way, or the same words already waiting in the queue, is not sent again
      // (five clicks used to queue the message five times).
      const inFlight = retrying.get(store) ?? new Set<string>();
      retrying.set(store, inFlight);
      if (inFlight.has(sessionId)) return false;
      const textOf = (m: { parts: Array<{ type: string; text?: string }> }) => m.parts.flatMap((p) => (p.type === 'text' && p.text !== undefined ? [p.text] : [])).join('\n');
      if (get().messages[sessionId]?.some((m) => m.queued === true && !m.paused && m.role === 'user' && textOf(m) === text)) return false;
      const attachments: AttachmentRef[] = prompt.parts.flatMap((p) => (p.type === 'image' ? [{ path: p.path, kind: 'image' as const }] : []));
      inFlight.add(sessionId);
      const send = (): Promise<boolean> => client.call('session.send', { sessionId, text, attachments }).then(() => true, (e: unknown) => {
        toast({ title: "Couldn't retry", description: e instanceof Error ? e.message : String(e), tone: 'error', sessionId });
        return false;
      });
      // ticket 1934: asked here, so every Retry (the reply, the menus, the cards) asks the same way.
      const check = retryCheck(client, store, sessionId, promptId);
      const sent = check === null ? send() : check().then((go) => (go && get().sessions[sessionId]?.status !== 'working' ? send() : false));
      return sent.finally(() => { inFlight.delete(sessionId); });
    },
    async stopTurn(sessionId) {
      // The host takes every queued message back (from any CLI, Grok's own queue included) and then stops the turn. Always through the host:
      // a message queued a moment ago may not have reached this window yet, and it must not run after a Stop either.
      // ticket 2014: the CLI may take a while to end the turn, so the press is shown now, until it ends. A second press keeps the
      // wait as it is: starting over took "Still stopping…" and Stop chat away from someone pressing again and again.
      // ticket 2017: asking to stop twice changes nothing, so the message itself carries Try again.
      const stop = async (): Promise<void> => {
        if (!stopWaits.has(sessionId)) {
          const done = (): void => {
            clearTimeout(timer); off(); stopWaits.delete(sessionId);
            store.setState((s) => { const { [sessionId]: _, ...stopping } = s.stopping; return { stopping }; });
          };
          const show = (v: 'asked' | 'slow'): void => store.setState((s) => ({ stopping: { ...s.stopping, [sessionId]: v } }));
          show('asked');
          const off = store.subscribe((s) => { if (s.sessions[sessionId]?.status !== 'working') done(); });
          const timer = setTimeout(() => show('slow'), INTERRUPT.stoppingSlowMs);
          stopWaits.set(sessionId, done);
        }
        await client.call('session.takeQueued', { sessionId, then: 'stop' }).catch((e: unknown) => {
          stopWaits.get(sessionId)?.();
          toast({ title: "Couldn't stop", description: e instanceof Error ? e.message : String(e), tone: 'error', action: { label: MCP.copy.tryAgain, onClick: () => void stop() } });
        });
      };
      await stop();
    },
    async sendQueuedNow(sessionId) {
      const r = await client.call('session.takeQueued', { sessionId, then: 'redirect' }).catch((e: unknown) => {
        toast({ title: INTERRUPT.copy.sendQueuedFailed, description: e instanceof Error ? e.message : String(e), tone: 'error' });
        return null;
      });
      const n = r?.count ?? 0;
      if (n > 1) toast({ title: INTERRUPT.copy.sentQueued(n) });
      return n;
    },
    async continueAfterRestart(sessionId) {
      return client.call('session.continueAfterRestart', { sessionId }).then((r) => r?.sent === true, (e: unknown) => {
        toast({ title: RESTART_RESUME.copy.failed, description: e instanceof Error ? e.message : String(e), tone: 'error' });
        return false;
      });
    },
    async dismissRestart(sessionId) {
      await client.call('session.dismissRestart', { sessionId }).catch(() => undefined);
    },
    async continueTurn(sessionId) {
      if (get().sessions[sessionId]?.status === 'working') return false;
      return client.call('session.send', { sessionId, text: INTERRUPT.continuePrompt, attachments: [] }).then(() => true, (e: unknown) => {
        toast({ title: "Couldn't continue", description: e instanceof Error ? e.message : String(e), tone: 'error' });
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
