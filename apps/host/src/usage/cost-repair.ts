import { correctedReplyCosts, type CostReply } from '@idx/protocol/measured';
import type { Db } from '../db/database.js';
import { forgetTurnSummaries } from '../sessions/session-store.js';

/**
 * IDX-1519: the one-time repair of cost figures stored before the driver fix.
 *
 * Claude Code restores a session's earlier running total into a resumed or forked call, and the driver used to start its baseline at 0 on every
 * launch, so the first reply after each resume was charged the whole history. New replies are right; this rewrites the old ones with the SAME rule
 * (`correctedReplyCosts` in `@idx/protocol/measured`, the only copy outside the SQL read in `usage-cost-fixed.ts`).
 *
 * What it writes, per chat, in one short transaction:
 *  - the usage part of each message whose cost differs: `costUsd` becomes the corrected figure and `costAsStoredUsd` keeps the figure first
 *    stored (audit and undo; its presence marks the reply as repaired, so no reader corrects it again);
 *  - the matching `usage_events` row: `cost_usd` corrected, the figure first stored kept in `cost_repair_events`;
 *  - one `cost_repair` row for the chat. A chat with a row is skipped by the repair and passed through by the SQL read, so a second run changes nothing.
 * Never touched: token counts, `totalCostUsd`, any reply with no total, a null cost or a cost that was not reported. A reported figure never
 * becomes 0 and "not reported" never becomes 0.
 *
 * Gemini: the Gemini CLI reports no cost, and the driver wrote 0 as a placeholder. Those 0s (cost and running total) become null (not reported),
 * and only for a Gemini chat (`sessions.kind = 'gemini'`, Antigravity included). Grok is left alone: its driver also wrote 0 for "not reported", but
 * Grok does report a cost when it has one, so a stored 0 cannot be told apart from a reported 0 (a free model); it is never guessed.
 *
 * The repair is data work, so it never runs inside the schema migration (a 460 MB database must not hold the host's start): the migration only
 * adds the `cost_repair_events` and `cost_repair` tables (so the backup-before-migration runs first), and this runs in the background after start, one chat
 * at a time, giving the event loop back between chunks. A crash leaves the chats not yet marked, so the next start continues.
 */
export const COST_REPAIR = {
  /** Bumped when the rule changes and chats must be looked at again. */
  rule: 1,
  startDelayMs: 4_000,
  /** One chunk works at most this long before the event loop gets a turn. */
  chunkMs: 40,
  pauseMs: 25,
  retryMs: 30_000,
} as const;

type UsagePartJson = { type?: unknown; costUsd?: unknown; totalCostUsd?: unknown; costAsStoredUsd?: unknown } & Record<string, unknown>;
interface Row { id: string; parts: string }

export interface ChatPlanChange { messageId: string; from: number | null; to: number | null }
export interface ChatPlan {
  /** Usage parts the chat holds. */
  replies: number;
  changes: ChatPlanChange[];
  /** The new `parts` JSON of each message that changes, by message id. */
  rewrite: Map<string, string>;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** What the repair would write for one chat: reads only. `kind` is the chat's agent (its session kind). */
export function planChat(db: Db, sessionId: string, kind: string): ChatPlan {
  const rows = db.prepare(`SELECT id, parts FROM messages WHERE session_id = ? AND role = 'system' AND parts LIKE '%"type":"usage"%' ORDER BY ts, rowid`).all(sessionId) as Row[];
  const parsed: Array<{ id: string; parts: UsagePartJson[]; usage: number[] }> = [];
  const replies: CostReply[] = [];
  for (const r of rows) {
    let parts: unknown;
    try { parts = JSON.parse(r.parts); } catch { continue; }
    if (!Array.isArray(parts)) continue;
    const usage: number[] = [];
    (parts as UsagePartJson[]).forEach((p, k) => {
      if (p && p.type === 'usage') { usage.push(k); replies.push({ cost: num(p.costUsd), total: num(p.totalCostUsd), repaired: p.costAsStoredUsd !== undefined }); }
    });
    if (usage.length > 0) parsed.push({ id: r.id, parts: parts as UsagePartJson[], usage });
  }
  const fixed = correctedReplyCosts(replies, kind);
  const changes: ChatPlanChange[] = [];
  const rewrite = new Map<string, string>();
  let n = 0;
  for (const m of parsed) {
    let touched = false;
    for (const k of m.usage) {
      const reply = replies[n]!;
      let cost = fixed[n] as number | null;
      n += 1;
      const p = m.parts[k]!;
      let total = num(p.totalCostUsd);
      if (kind === 'gemini' && p.costAsStoredUsd === undefined && p.costUsd === 0) { cost = null; if (total === 0) total = null; }
      if (cost === reply.cost) continue;
      m.parts[k] = { ...p, costUsd: cost, ...(total === num(p.totalCostUsd) ? {} : { totalCostUsd: total }), costAsStoredUsd: reply.cost };
      changes.push({ messageId: m.id, from: reply.cost, to: cost });
      touched = true;
    }
    if (touched) rewrite.set(m.id, JSON.stringify(m.parts));
  }
  return { replies: replies.length, changes, rewrite };
}

export interface RepairStatus { pending: number; done: number; changed: number }

export class CostRepair {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private running = false;

  constructor(private readonly db: Db, private readonly o: { log?: (msg: string, err?: unknown) => void; startDelayMs?: number; chunkMs?: number; pauseMs?: number; now?: () => number } = {}) {}

  private pendingIds(): Array<{ id: string; kind: string }> {
    return this.db.prepare(`SELECT s.id AS id, s.kind AS kind FROM sessions s
      WHERE s.kind != 'shell' AND NOT EXISTS (SELECT 1 FROM cost_repair r WHERE r.session_id = s.id)
      ORDER BY s.last_event_at DESC`).all() as Array<{ id: string; kind: string }>;
  }

  /** Chats still to look at, and what was done. A reader that sees `pending > 0` can rely on the read-side rule for those chats (it does by itself). */
  status(): RepairStatus {
    const r = this.db.prepare('SELECT COUNT(*) AS done, COALESCE(SUM(changed), 0) AS changed FROM cost_repair').get() as { done: number; changed: number };
    return { pending: this.pendingIds().length, done: r.done, changed: r.changed };
  }

  /** Repairs one chat now, in one transaction. Returns how many replies changed. A chat already repaired changes nothing. */
  repairChat(sessionId: string, kind: string): number {
    const now = (this.o.now ?? Date.now)();
    return this.db.transaction((): number => {
      if (this.db.prepare('SELECT 1 FROM cost_repair WHERE session_id = ?').get(sessionId)) return 0;
      const plan = planChat(this.db, sessionId, kind);
      const upd = this.db.prepare('UPDATE messages SET parts = ? WHERE id = ?');
      for (const [id, parts] of plan.rewrite) upd.run(parts, id);
      if (plan.rewrite.size > 0) forgetTurnSummaries(this.db, sessionId);
      const keep = this.db.prepare(`INSERT OR IGNORE INTO cost_repair_events (event_id, cost_usd_first) SELECT id, cost_usd FROM usage_events WHERE id = ? AND kind = 'turn'`);
      const ev = this.db.prepare(`UPDATE usage_events SET cost_usd = ?, cost_source = CASE WHEN ? IS NULL THEN 'none' ELSE 'cli' END WHERE id = ? AND kind = 'turn'`);
      for (const c of plan.changes) { const id = `turn:${c.messageId}`; keep.run(id); ev.run(c.to, c.to, id); }
      this.db.prepare('INSERT INTO cost_repair (session_id, done_at, replies, changed, rule) VALUES (?, ?, ?, ?, ?)').run(sessionId, now, plan.replies, plan.changes.length, COST_REPAIR.rule);
      return plan.changes.length;
    })();
  }

  /** Repairs chats until the time budget is spent. Returns true when no chat is left. */
  runChunk(budgetMs: number = this.o.chunkMs ?? COST_REPAIR.chunkMs): boolean {
    const t0 = Date.now();
    const todo = this.pendingIds();
    for (const c of todo) {
      this.repairChat(c.id, c.kind);
      if (Date.now() - t0 >= budgetMs) return false;
    }
    return true;
  }

  /** The whole repair now, in the caller's thread (tests, and a measure). */
  runAll(): RepairStatus {
    for (const c of this.pendingIds()) this.repairChat(c.id, c.kind);
    return this.status();
  }

  /** Starts (or continues) the repair in the background. Safe to call again. */
  start(): void {
    if (this.stopped || this.running) return;
    this.running = true;
    this.schedule(this.o.startDelayMs ?? COST_REPAIR.startDelayMs);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number): void {
    this.timer = setTimeout(() => { this.timer = null; this.step(); }, ms);
    this.timer.unref?.();
  }

  private step(): void {
    if (this.stopped) return;
    try {
      if (this.runChunk()) { this.running = false; this.o.log?.('cost repair finished'); return; }
    } catch (err) {
      // A locked database or a bad row: try again later; the chats not yet marked stay as they were.
      this.o.log?.('cost repair chunk failed', err);
      this.schedule(COST_REPAIR.retryMs);
      return;
    }
    this.schedule(this.o.pauseMs ?? COST_REPAIR.pauseMs);
  }
}
