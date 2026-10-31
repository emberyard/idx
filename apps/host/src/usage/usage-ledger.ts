import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACCOUNT_KIND_INFO, DATA_PERMISSIONS, USAGE_LEDGER, type AccountKindId } from '@idx/protocol/config';
import { localDay, type UsageDailyRow, type UsageStatus } from '@idx/protocol/observability';
import type { HostSettings, Part } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

type UsagePart = Extract<Part, { type: 'usage' }>;
export type UsageKind = (typeof USAGE_LEDGER.kinds)[number];

/** The chat a turn belongs to (only ids, the kind and the title the ticket key is read from). */
export interface LedgerSession { id: string; kind: string; projectId: string; profileId: string; title: string }

export interface LedgerDeps {
  db: Db;
  now: () => number;
  settings: { get(): Pick<HostSettings, 'usageTracking'> };
  /** The account's kind and whether it is billed per token; absent or throwing = the pool stays unknown (NULL). */
  account?: ((profileId: string) => { kind: AccountKindId; metered: boolean } | undefined) | undefined;
  /** Where Export writes (the user's Downloads folder). */
  exportDir: () => string;
  log: (msg: string, err?: unknown) => void;
}

/** A Jira-style ticket key in a chat title (`Fix IDX-496 ledger` = IDX-496); the time ledger reads the same rule. */
export const TICKET_KEY = /\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b/;

/**
 * IDX-496 usage ledger: one append-only row per turn, plus feature events (open, switch, terminal, search) for frecency
 * (IDX-539) and the usage timeline (IDX-540). Local SQLite only; counts, ids and names, never content. Recording can be
 * switched off (`usageTracking`), the table reset, and every row exported. A write that fails is logged and dropped: the
 * ledger must never break a chat.
 */
export class UsageLedger {
  constructor(private readonly d: LedgerDeps) {}

  enabled(): boolean { return this.d.settings.get().usageTracking !== false; }

  /** One turn's usage part. `messageId` makes it idempotent: the same turn re-delivered or re-read is stored once. */
  recordTurn(session: LedgerSession, messageId: string, part: UsagePart, ts: number): void {
    if (!this.enabled()) return;
    this.guard(() => {
      const acct = this.account(session.profileId);
      const cli = acct && ACCOUNT_KIND_INFO[acct.kind].agent === 'antigravity' ? 'agy' : session.kind;
      // Cost is never invented: a CLI that reported none stores NULL, not 0 (0 would read as "free").
      const cost = part.costUsd > 0 ? part.costUsd : null;
      this.d.db.prepare(`INSERT OR IGNORE INTO usage_events
        (id, kind, ts, day, cli, origin, model, requested_model, account_id, pool, metered, in_total, cache_read, cache_write, out, reasoning, calls,
         cost_usd, cost_source, fast, effort, duration_ms, session_id, project_id, ticket_key)
        VALUES (?, 'turn', ?, ?, ?, 'chat', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        `turn:${messageId}`, ts, localDay(ts), cli, part.model ?? null, part.requestedModel ?? null, part.profileId ?? session.profileId,
        acct?.kind ?? null, acct === undefined ? null : acct.metered ? 1 : 0,
        part.inputTokens, part.cacheReadTokens ?? null, part.cacheWriteTokens ?? null, part.outputTokens, part.reasoningTokens ?? null, part.calls ?? null,
        cost, cost === null ? 'none' : 'cli', part.fastMode === undefined ? null : part.fastMode ? 1 : 0, part.effort ?? null, part.durationMs,
        session.id, session.projectId, TICKET_KEY.exec(session.title)?.[1] ?? null);
    });
  }

  /** A feature event (not a turn). `featureId` is a validated dotted name; no text from the user ever goes in. */
  recordEvent(kind: Exclude<UsageKind, 'turn'>, featureId: string, ctx: { sessionId?: string | undefined; projectId?: string | undefined; cli?: string | undefined } = {}): void {
    if (!this.enabled() || !USAGE_LEDGER.featureIdPattern.test(featureId) || featureId.length > USAGE_LEDGER.featureIdMaxChars) return;
    this.guard(() => {
      const ts = this.d.now();
      this.d.db.prepare(`INSERT INTO usage_events (id, kind, feature_id, ts, day, cli, origin, cost_source, session_id, project_id)
        VALUES (?, ?, ?, ?, ?, ?, 'chat', 'none', ?, ?)`).run(`${kind}:${randomUUID()}`, kind, featureId, ts, localDay(ts), ctx.cli ?? null, ctx.sessionId ?? null, ctx.projectId ?? null);
    });
  }

  /**
   * IDX-747 P5: dollars the CLIs reported on METERED accounts today and this calendar month, and for one chat. Turns that reported
   * no cost (NULL) add nothing; a plan account (metered 0 or unknown) never counts. Reads the ledger even when recording is off.
   */
  spend(sessionId?: string): { dayUsd: number; monthUsd: number; chatUsd: number | null } {
    const now = this.d.now();
    const day = localDay(now);
    const monthPrefix = `${day.slice(0, 7)}-`;
    const sum = (where: string, ...args: (string | number)[]): number => {
      const r = this.d.db.prepare(`SELECT COALESCE(SUM(cost_usd), 0) AS v FROM usage_events WHERE kind = 'turn' AND metered = 1 AND cost_usd IS NOT NULL AND ${where}`).get(...args) as { v: number };
      return r.v;
    };
    return {
      dayUsd: sum('day = ?', day),
      monthUsd: sum('day >= ? AND day <= ?', `${monthPrefix}01`, `${monthPrefix}31`),
      chatUsd: sessionId ? sum('session_id = ?', sessionId) : null,
    };
  }

  status(): UsageStatus {
    const r = this.d.db.prepare('SELECT COUNT(*) AS n, MIN(day) AS since FROM usage_events').get() as { n: number; since: string | null };
    return { enabled: this.enabled(), rows: r.n, since: r.since };
  }

  /** The daily rollup of turns, newest day first. */
  daily(days: number = USAGE_LEDGER.dailyDefaultDays): UsageDailyRow[] {
    const from = new Date(this.d.now());
    from.setDate(from.getDate() - days);
    const rows = this.d.db.prepare('SELECT * FROM usage_daily WHERE day >= ? ORDER BY day DESC, cli, model').all(localDay(from.getTime())) as Array<Record<string, unknown>>;
    const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
    return rows.map((r) => ({
      day: String(r['day']), cli: String(r['cli'] ?? ''), pool: (r['pool'] as string | null) ?? null, accountId: (r['account_id'] as string | null) ?? null,
      model: (r['model'] as string | null) ?? null, fast: r['fast'] === null || r['fast'] === undefined ? null : r['fast'] === 1,
      turns: Number(r['turns']), inTotal: num(r['in_total']), cacheRead: num(r['cache_read']), cacheWrite: num(r['cache_write']), out: num(r['out']),
      reasoning: num(r['reasoning']), costCliUsd: num(r['cost_cli']), costEstimatedUsd: num(r['cost_estimated']), unpricedTurns: Number(r['unpriced_turns'] ?? 0),
    }));
  }

  /** Deletes every row (recording stays as the switch has it). */
  reset(): number { return this.d.db.prepare('DELETE FROM usage_events').run().changes; }

  /** Every row as JSON in the Downloads folder (raw column names, so a later import or sync reads them as they are). */
  export(): { path: string; rows: number } {
    const rows = this.d.db.prepare('SELECT * FROM usage_events ORDER BY ts, id').all();
    const dir = this.d.exportDir();
    mkdirSync(dir, { recursive: true });
    const stamp = new Date(this.d.now()).toISOString().replace(/[:.]/g, '-').slice(0, USAGE_LEDGER.exportStampChars);
    const path = join(dir, `${USAGE_LEDGER.exportFilePrefix}-${stamp}.json`);
    writeFileSync(path, JSON.stringify({ schema: 1, exportedAt: this.d.now(), table: 'usage_events', rows }, null, 1), { mode: DATA_PERMISSIONS.fileMode });
    return { path, rows: rows.length };
  }

  private account(profileId: string): { kind: AccountKindId; metered: boolean } | undefined {
    try { return this.d.account?.(profileId); } catch { return undefined; }
  }

  private guard(write: () => void): void {
    try { write(); } catch (err) { this.d.log('usage ledger write failed', err); }
  }
}
