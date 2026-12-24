import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { CONTROL_LIMITS as L, ORCH_MCP } from '@idx/protocol/config-control';
import type { McpAuditRow, MemoryItem, Message } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { hideSecrets } from '@idx/protocol/secret-mask';

/**
 * IDX-1271: who is calling. The app gives every agent program it starts `IDX_CHAT_ID` and `IDX_CHAT_TOKEN` (an HMAC of the chat id with a
 * secret kept in the app's database). The server forwards both; a chat id without its token is an unknown caller. This stops a chat
 * claiming to be another one by accident or because a page told it to; it does not stop a hostile program of the same Mac user, which can
 * read the database too.
 */
export class CallerIdentity {
  private secret: Buffer | null = null;
  static readonly key = 'cli-bridge:secret';
  constructor(private readonly db: Db) {}

  private key(): Buffer {
    if (this.secret) return this.secret;
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(CallerIdentity.key) as { value: string } | undefined;
    let hex = row ? (JSON.parse(row.value) as unknown) : null;
    if (typeof hex !== 'string' || !/^[a-f0-9]{64}$/.test(hex)) {
      hex = randomBytes(L.secretBytes).toString('hex');
      this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(CallerIdentity.key, JSON.stringify(hex));
    }
    this.secret = Buffer.from(hex as string, 'hex');
    return this.secret;
  }

  token(chatId: string): string {
    return createHmac('sha256', this.key()).update(`idx-chat:${chatId}`).digest('hex').slice(0, L.tokenChars);
  }

  /** The verified chat id, or undefined. */
  verify(chatId: string | undefined, token: string | undefined): string | undefined {
    if (!chatId || !token) return undefined;
    const want = Buffer.from(this.token(chatId));
    const got = Buffer.from(token);
    return want.length === got.length && timingSafeEqual(want, got) ? chatId : undefined;
  }
}

export interface AuditEntry { tool: string; group: string; caller: string | undefined; verified: boolean; outcome: string; ms: number; target?: string | undefined; read: boolean }

/** IDX-1271: one row per agent call; a read repeated by the same caller within `auditReadSampleMs` adds to the last row's count instead. */
export class McpAudit {
  constructor(private readonly db: Db, private readonly now: () => number) {}

  add(e: AuditEntry): void {
    const at = this.now();
    if (e.read && e.outcome === 'ok') {
      const last = this.db.prepare('SELECT id FROM mcp_audit WHERE tool = ? AND caller IS ? AND outcome = ? AND at > ? ORDER BY id DESC LIMIT 1')
        .get(e.tool, e.caller ?? null, 'ok', at - L.auditReadSampleMs) as { id: number } | undefined;
      if (last) { this.db.prepare('UPDATE mcp_audit SET count = count + 1, ms = ? WHERE id = ?').run(Math.round(e.ms), last.id); return; }
    }
    this.db.prepare('INSERT INTO mcp_audit (at, tool, grp, caller, verified, outcome, ms, target) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(at, e.tool, e.group, e.caller ?? null, e.verified ? 1 : 0, e.outcome, Math.max(0, Math.round(e.ms)), e.target === undefined ? null : hideSecrets(e.target));
    this.db.prepare('DELETE FROM mcp_audit WHERE id <= (SELECT id FROM mcp_audit ORDER BY id DESC LIMIT 1 OFFSET ?)').run(L.auditKeep);
  }

  list(limit: number = L.auditShown): McpAuditRow[] {
    const rows = this.db.prepare('SELECT * FROM mcp_audit ORDER BY id DESC LIMIT ?').all(limit) as Array<{ id: number; at: number; tool: string; grp: string; caller: string | null; verified: number; outcome: string; ms: number; target: string | null; count: number }>;
    return rows.map((r) => ({ id: r.id, at: r.at, tool: r.tool, group: r.grp, caller: r.caller, verified: r.verified === 1, outcome: r.outcome, ms: r.ms, target: r.target, count: r.count }));
  }
}

type ItemRow = { id: string; scope: 'user' | 'project'; project_id: string | null; text: string; why: string | null; state: MemoryItem['state']; caller: string | null; cli: string | null; created_at: number; decided_at: number | null; expires_at: number | null };
const item = (r: ItemRow): MemoryItem => ({ id: r.id, scope: r.scope, projectId: r.project_id, text: r.text, why: r.why, state: r.state, caller: r.caller, cli: r.cli, createdAt: r.created_at, decidedAt: r.decided_at, expiresAt: r.expires_at });

/** IDX-1271: memory the app owns. An agent only suggests; the person keeps or dismisses. Nothing is deleted; expired items stop being read. */
export class MemoryItems {
  constructor(private readonly db: Db, private readonly now: () => number) {}

  propose(p: { scope: 'user' | 'project'; projectId: string | null; text: string; why?: string | undefined; expiresInDays?: number | undefined; caller: string | null; cli: string | null }): MemoryItem {
    const id = randomUUID();
    const at = this.now();
    const exp = p.expiresInDays ? at + p.expiresInDays * L.dayMs : null;
    this.db.prepare('INSERT INTO memory_items (id, scope, project_id, text, why, state, caller, cli, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, p.scope, p.scope === 'project' ? p.projectId : null, p.text, p.why ?? null, 'pending', p.caller, p.cli, at, exp);
    return this.get(id)!;
  }

  get(id: string): MemoryItem | undefined {
    const r = this.db.prepare('SELECT * FROM memory_items WHERE id = ?').get(id) as ItemRow | undefined;
    return r ? item(r) : undefined;
  }

  /** Suggestions from one caller in the last hour (the brake). */
  recentBy(caller: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM memory_items WHERE caller = ? AND created_at > ?')
      .get(caller, this.now() - L.hourMs) as { n: number }).n;
  }

  pending(limit: number = L.memoryPendingShown): MemoryItem[] {
    return (this.db.prepare("SELECT * FROM memory_items WHERE state = 'pending' ORDER BY created_at DESC LIMIT ?").all(limit) as ItemRow[]).map(item);
  }

  decide(id: string, decision: 'keep' | 'dismiss'): MemoryItem | undefined {
    this.db.prepare("UPDATE memory_items SET state = ?, decided_at = ? WHERE id = ? AND state = 'pending'").run(decision === 'keep' ? 'kept' : 'dismissed', this.now(), id);
    return this.get(id);
  }

  /** Kept, not expired, for the person (user) and/or one project; newest first; a plain word match when a query is given. */
  search(o: { query?: string | undefined; user: boolean; projectId: string | null; limit: number }): MemoryItem[] {
    const rows = this.db.prepare("SELECT * FROM memory_items WHERE state = 'kept' AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC LIMIT 500").all(this.now()) as ItemRow[];
    const words = (o.query ?? '').toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    return rows
      .filter((r) => (r.scope === 'user' ? o.user : o.projectId !== null && r.project_id === o.projectId))
      .filter((r) => words.length === 0 || words.some((w) => r.text.toLowerCase().includes(w) || (r.why ?? '').toLowerCase().includes(w)))
      .slice(0, o.limit).map(item);
  }
}

/** IDX-1271: what a chat is doing, in plain words, from its newest rows (no model, no message text). */
export function activityOf(messages: readonly Message[]): string {
  const A = ORCH_MCP.activity;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    for (let j = m.parts.length - 1; j >= 0; j--) {
      const p = m.parts[j]!;
      if (p.type === 'tool_use') {
        const n = p.name.toLowerCase();
        if (/bash|shell|command|exec|terminal/.test(n)) return A.command;
        if (/edit|write|patch|multiedit|notebook/.test(n)) return A.editing;
        if (/read|view|cat/.test(n)) return A.reading;
        if (/grep|glob|search|find|ls/.test(n)) return A.searching;
        if (/web|fetch|browse/.test(n)) return A.web;
        if (/task|agent/.test(n)) return A.agent;
        return A.tool;
      }
      if (p.type === 'thinking') return A.thinking;
      if (p.type === 'text' && m.role === 'assistant') return A.writing;
    }
  }
  return A.thinking;
}

/** The newest usage-limit notice of a chat that is still in force (rejected and not reset yet). */
export function limitOf(messages: readonly Message[], now: number, accountId?: string): number | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    for (const p of messages[i]!.parts) {
      // ticket 1648: a notice written for another account is not this chat's limit.
      if (p.type === 'notice' && p.limitStatus === 'rejected') return (p.accountId !== undefined && accountId !== undefined && p.accountId !== accountId) ? null : p.resetsAt !== undefined && p.resetsAt > now ? p.resetsAt : null;
    }
  }
  return null;
}
