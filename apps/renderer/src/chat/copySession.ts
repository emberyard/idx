import { Copy, FileText, MessagesSquare, Wrench } from 'lucide-react';
import { create } from 'zustand';
import { AGENT_CHOICE_LABEL, SESSION_COPY, keysFor } from '#config';
import type { HostClient, Session } from '../host/rpc';
import type { MenuEntry } from '../ui';
import { copyPlainText } from '../terminal';
import { fullHistory } from '../store/hydrate';
import type { IdxState, IdxStore } from '../store/store';
import { agentOfSession } from '../ui/CliMark';
import { lastAnswerMarkdown, transcriptMarkdown } from './transcriptMarkdown';

/** What to copy of a session. */
export type SessionCopyScope = { kind: 'whole' } | { kind: 'lastAnswer' } | { kind: 'lastTurns'; count: number };

const C = SESSION_COPY.copy;

/** Whether the menu's "Include tool work" is on: a per-viewer convenience kept in localStorage (never required to work). */
const readTools = (): boolean => { try { return localStorage.getItem(SESSION_COPY.toolsPrefKey) === '1'; } catch { return false; } };
export const useSessionCopyPrefs = create<{ tools: boolean; setTools(v: boolean): void }>((set) => ({
  tools: readTools(),
  setTools: (tools) => { try { localStorage.setItem(SESSION_COPY.toolsPrefKey, tools ? '1' : '0'); } catch { /* private window */ } set({ tools }); },
}));

/** ticket 1975: who answered this chat, for the headings of a copied transcript. An added agent is called what you called it. */
export function assistantName(state: Pick<IdxState, 'sessions' | 'profiles'>, sessionId: string): string {
  const session = state.sessions[sessionId];
  if (!session) return AGENT_CHOICE_LABEL.claude;
  const agent = agentOfSession(session, state.profiles) ?? session.kind;
  if (agent === 'acp') return state.profiles.find((p) => p.id === session.profileId)?.label ?? AGENT_CHOICE_LABEL.acp;
  return (AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[agent] ?? AGENT_CHOICE_LABEL.claude;
}

const scopeName = (s: SessionCopyScope): string =>
  s.kind === 'whole' ? 'session' : s.kind === 'lastAnswer' ? 'last answer' : s.count === 1 ? 'last reply' : `last ${s.count} replies`;

export interface SessionCopyDeps { client: HostClient; store: IdxStore; sessionId: string; title: string }

/**
 * Copies the chat's session as Markdown. When a terminal holds the chat it is built from the CLI's own saved transcript, read
 * by the host at that moment (read-only), so an answer that has just landed is included.
 */
export async function copySessionMarkdown(d: SessionCopyDeps, scope: SessionCopyScope, tools: boolean): Promise<boolean> {
  const { client, store, sessionId } = d;
  const session: Session | undefined = store.getState().sessions[sessionId];
  // A terminal holds the chat: its turns live in the CLI's transcript, which the host reads right now (read-only). Else the stored turns.
  const fresh = session?.handoff ? await client.call('session.transcript', { sessionId }).catch(() => null) : null;
  const messages = fresh?.available ? fresh.messages : await fullHistory(client, store, sessionId);
  const name = assistantName(store.getState(), sessionId);
  const md = scope.kind === 'lastAnswer'
    ? lastAnswerMarkdown(messages) ?? ''
    : transcriptMarkdown(d.title, messages, name, { tools, ...(scope.kind === 'lastTurns' ? { lastTurns: scope.count } : {}) });
  return copyPlainText(md, `${scopeName(scope)} as Markdown`);
}

export function sessionCopyEntries(d: SessionCopyDeps, agy: boolean, tools: boolean): MenuEntry[] {
  const off = agy;
  const run = (scope: SessionCopyScope) => () => { void copySessionMarkdown(d, scope, tools); };
  const item = (id: string, label: string, scope: SessionCopyScope, extra: Partial<Extract<MenuEntry, { kind: 'item' }>> = {}): MenuEntry =>
    ({ kind: 'item', id, label, icon: FileText, disabled: off, ...(off ? { description: C.agyNone } : {}), onSelect: run(scope), ...extra });
  return [
    item('copy-md-whole', C.whole, { kind: 'whole' }, { icon: MessagesSquare, keys: keysFor('session.copyMarkdown') }),
    item('copy-md-last-answer', C.lastAnswer, { kind: 'lastAnswer' }, { icon: Copy }),
    ...SESSION_COPY.lastTurns.map((n) => item(`copy-md-turns-${n}`, C.lastTurns(n), { kind: 'lastTurns', count: n })),
    { kind: 'separator', id: 'copy-md-sep' },
    { kind: 'item', id: 'copy-md-tools', label: C.tools, description: tools ? C.toolsHint : C.toolsOff, icon: Wrench, checked: tools, disabled: off,
      onSelect: () => useSessionCopyPrefs.getState().setTools(!tools) },
  ];
}
