import type { ChatRules, HostSettings, WorkingRulesState } from '@idx/protocol/schemas';
import { channelFor, composePack, resolveRules, type ResolveInput, type RulesChannel } from '@idx/protocol/working-rules';
import type { HostDeps } from '../context.js';

type Sent = NonNullable<ChatRules['sent']>;
const sentKey = (sessionId: string): string => `rulesSent:${sessionId}`;
const dueKey = (sessionId: string): string => `rulesDue:${sessionId}`;

/**
 * IDX-547: the Working rules pack. Resolves project > user > built-in from host settings, composes the exact text,
 * and remembers what each chat was actually handed so the chat can show it. Never touches the user's project files.
 */
export class RulesService {
  /** IDX-509: the pack header in force for a project (set after start-up by the layered-defaults service). */
  headerOf?: (projectId?: string) => string | undefined;

  constructor(private readonly deps: Pick<HostDeps, 'db' | 'now'> & { settings: { get(): HostSettings } }) {}

  private input(projectId?: string): ResolveInput {
    const s = this.deps.settings.get();
    const header = this.headerOf?.(projectId);
    return { enabled: s.workingRulesEnabled !== false, user: s.workingRules, ...(projectId ? { project: s.workingRulesByProject?.[projectId] } : {}), ...(header !== undefined ? { header } : {}) };
  }

  state(projectId?: string): WorkingRulesState {
    const input = this.input(projectId);
    return { enabled: input.enabled !== false, rules: resolveRules(input), pack: composePack(input).text };
  }

  /** The text to hand a chat of this project now (empty = nothing). */
  pack(projectId: string): { text: string; ruleIds: string[] } {
    return composePack(this.input(projectId));
  }

  /** Remembers exactly what was handed to the CLI (replaces an earlier record: a Claude chat re-sends at every launch). */
  recordSent(sessionId: string, text: string, ruleIds: string[]): void {
    const sent: Sent = { at: this.deps.now(), text, ruleIds };
    this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(sentKey(sessionId), JSON.stringify(sent));
  }

  /** ticket 1936: a chat that got the pack with its first message lost it to a compaction: it goes again with the next message. */
  markDue(sessionId: string): void {
    this.deps.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(dueKey(sessionId), 'true');
  }

  due(sessionId: string): boolean {
    return this.deps.db.prepare('SELECT 1 FROM settings WHERE key = ?').get(dueKey(sessionId)) !== undefined;
  }

  clearDue(sessionId: string): void {
    this.deps.db.prepare('DELETE FROM settings WHERE key = ?').run(dueKey(sessionId));
  }

  sent(sessionId: string): Sent | undefined {
    const row = this.deps.db.prepare('SELECT value FROM settings WHERE key = ?').get(sentKey(sessionId)) as { value: string } | undefined;
    if (!row) return undefined;
    try {
      const v = JSON.parse(row.value) as Sent;
      return typeof v.text === 'string' && typeof v.at === 'number' ? v : undefined;
    } catch {
      return undefined;
    }
  }

  forChat(sessionId: string, kind: string, projectId: string): ChatRules {
    const channel: RulesChannel = channelFor(kind);
    const pack = this.pack(projectId);
    const sent = this.sent(sessionId);
    return { channel, enabled: channel !== 'none' && pack.text !== '', ...(sent ? { sent } : {}), pending: channel === 'none' ? '' : pack.text };
  }
}
