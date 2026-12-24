import type { ShellRun } from '@idx/protocol/check-runs';
import { SHIP_HOST } from '@idx/protocol/config-review';
import { sentences, spokenSummary } from '@idx/protocol/spoken';
import type { Message, Session } from '@idx/protocol/schemas';
import type { ReviewMark } from '@idx/protocol/schemas';
import { shellRunsOf } from '../recap/turn-runs.js';
import type { ShipHost } from './ship-host.js';

/**
 * IDX-1166 lane C: the ship services' view of the rest of the host, built from the session service, the review store and the Jira link.
 * The two readers of a chat's messages are pure so they are tested on their own.
 */

/** One line per turn that changed files: when it ended and the first sentence of what the agent said last before that summary. Oldest first. */
export function turnLines(messages: readonly Message[]): Array<{ ts: number; line: string }> {
  const out: Array<{ ts: number; line: string }> = [];
  let reply: string | null = null;
  for (const m of messages) {
    if (m.role === 'assistant') {
      const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
      if (text !== '') reply = text;
    } else if (m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text.trim() !== '')) {
      reply = null;
    } else if (m.role === 'system' && m.parts.some((p) => p.type === 'files_changed')) {
      const first = sentences(spokenSummary(reply) ?? '')[0];
      if (first !== undefined && first.trim() !== '') out.push({ ts: m.ts, line: first.trim() });
      reply = null;
    }
  }
  return out;
}

/** The shell commands a chat ran (any tool call whose input has a `command` string), oldest first, with how each stands now. */
export function commandsOf(messages: readonly Message[]): ShellRun[] {
  const main = messages.filter((m) => m.parentToolUseId === undefined);
  return shellRunsOf(main, main.flatMap((m) => m.parts.flatMap((p) => (p.type === 'files_changed' ? p.files.map((f) => f.path) : []))));
}

export interface ShipWiringDeps {
  sessions: {
    get(id: string): Session;
    list(opts?: { includeArchived?: boolean }): Session[];
    cwdFor(s: Pick<Session, 'projectId'> & { id?: string | undefined }): string;
    messages(id: string, opts?: { limit?: number }): { messages: Message[] };
    send(id: string, input: { text: string; delivery?: 'queue' | 'now' | undefined }): Promise<{ messageId: string }>;
    review: { chatFiles(id: string, cwd: string): string[]; store: { accepted(id: string): ReviewMark[] } };
  };
  links: { chat(id: string): { key: string } | null };
  /** Chats a window reports as in front right now. */
  focused: (sessionId: string) => boolean;
}


export function buildShipHost(d: ShipWiringDeps): ShipHost {
  return {
    session: (id) => {
      const s = d.sessions.get(id);
      return { id: s.id, projectId: s.projectId, cwd: d.sessions.cwdFor(s), title: s.title, ticket: s.labels?.ticket ?? null, archived: s.archived };
    },
    chatFiles: (id, cwd) => d.sessions.review.chatFiles(id, cwd),
    accepted: (id) => d.sessions.review.store.accepted(id),
    turns: (id) => turnLines(d.sessions.messages(id, { limit: SHIP_HOST.limits.messagesRead }).messages),
    commands: (id) => commandsOf(d.sessions.messages(id, { limit: SHIP_HOST.limits.messagesRead }).messages),
    otherWriter: (id, cwd) => {
      for (const o of d.sessions.list()) {
        if (o.id === id || o.status !== 'working') continue;
        try { if (d.sessions.cwdFor(o) === cwd) return o.title; } catch { /* a chat whose folder cannot be read is not working here */ }
      }
      return null;
    },
    jiraKey: (id) => { try { return d.links.chat(id)?.key ?? null; } catch { return null; } },
    send: (id, input) => d.sessions.send(id, input),
    visible: (id) => d.focused(id),
  };
}
