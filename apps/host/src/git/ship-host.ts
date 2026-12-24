import type { ShellRun } from '@idx/protocol/check-runs';
import type { ReviewMark } from '@idx/protocol/schemas';
import { SHIP_HOST } from '@idx/protocol/config-review';

/**
 * IDX-1166 lane C: what the ship services ask of the rest of the host (the chat, its review, its messages). One small interface, so the
 * services are tested against a scratch repository with no session service behind them.
 */

export interface ShipSession { id: string; projectId: string; cwd: string; title: string; ticket: string | null; archived: boolean }

export interface ShipHost {
  /** The chat. Throws NotFound when it is gone. */
  session(id: string): ShipSession;
  /** Paths this chat changed (its turns' files), relative to its folder. */
  chatFiles(id: string, cwd: string): string[];
  /** The owner's accepted marks (lane B). */
  accepted(id: string): ReviewMark[];
  /** One line per turn that changed files: when it ended and the first sentence of its summary (`spokenSummary`). Oldest first. */
  turns(id: string): Array<{ ts: number; line: string }>;
  /** The shell commands this chat ran. */
  commands(id: string): ShellRun[];
  /** The title of ANOTHER chat that is working in this folder, or null. */
  otherWriter(id: string, cwd: string): string | null;
  /** The ticket key the owner tagged the chat with (Jira), or null. */
  jiraKey(id: string): string | null;
  /** A message to the agent, exactly like the owner typing it. */
  send(id: string, input: { text: string; delivery?: 'queue' | 'now' | undefined }): Promise<{ messageId: string }>;
  /** The chat is open in a window right now. */
  visible(id: string): boolean;
  /** The chat is the chat's own copy (branch `idx/…`). */
  isCopy?: ((id: string) => boolean) | undefined;
}

/** A ticket key in some text (a branch, a chat title), or null. The host never makes one up. */
export function keyIn(text: string): string | null {
  const m = SHIP_HOST.keyAnywhere.exec(text);
  return m ? m[1]! : null;
}

/** The ticket key for a chat (spec 5.5): the owner's tag, the chat's label, then the branch name, then the title. First that answers. */
export function ticketKeyFor(s: { ticket: string | null; title: string }, jira: string | null, branch: string): string | null {
  return jira ?? s.ticket ?? keyIn(branch) ?? keyIn(s.title);
}

/** `feat/<KEY>-<slug>` when a key is known, else `idx/<slug>`. The slug is the chat title: lower-case, a-z, 0-9 and "-", at most 40. */
export function suggestedBranch(title: string, key: string | null, slugMax: number): string {
  // The key is in the branch name already: a title that starts with that whole key is not slugged with it a second time.
  // `IDX-1` is not the start of `IDX-10` (the next character would be a digit).
  const next = key === null ? undefined : title[key.length];
  const keyIsPrefix = key !== null && title.toUpperCase().startsWith(key.toUpperCase()) && (next === undefined || !/[A-Za-z0-9]/.test(next));
  const bare = keyIsPrefix && key !== null ? title.slice(key.length) : title;
  const slug = bare.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, slugMax).replace(/-+$/, '') || 'changes';
  return key === null ? `idx/${slug}` : `feat/${key}-${slug}`;
}

/** The settings keys the ship sheet remembers per project (spec 5.4). */
export const baseKey = (projectId: string): string => `${SHIP_HOST.settings.basePrefix}${projectId}`;
export const draftKey = (projectId: string): string => `${SHIP_HOST.settings.draftPrefix}${projectId}`;
