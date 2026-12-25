import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACCOUNT_KIND_INFO, DATA_PERMISSIONS, USAGE_LEDGER, USAGE_PAGE, type AccountKindId } from '@idx/protocol/config';
import { attributeShares, localDay, type ActivityExportParams, type ActivityQuery, type ActivityResult, type UsageCostBar, type UsageDailyRow, type UsageEaters, type UsageStatus } from '@idx/protocol/observability';
import type { HostSettings, Part } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { exportActivity, queryActivity } from './usage-activity.js';
import { USAGE_EVENTS_FIXED, usageEventsFixed } from './usage-cost-fixed.js';
import type { UsageSamples } from './usage-samples.js';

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

/** Ticket 1998: recorded events looked at per step of the paged sum. */
const SUM_PAGE = 4000;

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
      const cost = part.costUsd !== null && part.costUsd > 0 ? part.costUsd : null;
      this.d.db.prepare(`INSERT OR IGNORE INTO usage_events
        (id, kind, ts, day, cli, origin, model, requested_model, account_id, pool, metered, in_total, cache_read, cache_write, out, reasoning, calls,
         cost_usd, cost_source, fast, effort, duration_ms, session_id, project_id, ticket_key)
        VALUES (?, 'turn', ?, ?, ?, 'chat', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        `turn:${messageId}`, ts, localDay(ts), cli, part.model ?? null, part.requestedModel ?? null, part.profileId ?? session.profileId,
        acct?.kind ?? null, acct === undefined ? null : acct.metered ? 1 : 0,
        part.inputTokens, part.cacheReadTokens ?? null, part.cacheWriteTokens ?? null, part.outputTokens, part.reasoningTokens ?? null, part.calls ?? null,
        cost, cost === null ? 'none' : 'cli', part.fastMode === undefined ? null : part.fastMode ? 1 : 0, part.effort ?? null, Number.isFinite(part.durationMs) && part.durationMs >= 0 && part.durationMs <= USAGE_LEDGER.maxTurnMs ? part.durationMs : null, // ticket 1547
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
   * IDX-1519: each reply counts once. The rows read are the corrected ones (`usage-cost-fixed.ts`, the shared cost rule), so a chat that was
   * resumed is not charged its whole history again and the alert line is not crossed by a figure that was never spent.
   */
  spend(sessionId?: string): { dayUsd: number; monthUsd: number; chatUsd: number | null } {
    const now = this.d.now();
    const day = localDay(now);
    const monthPrefix = `${day.slice(0, 7)}-`;
    const sum = (where: string, ...args: (string | number)[]): number => {
      const r = this.d.db.prepare(`SELECT COALESCE(SUM(cost_usd), 0) AS v FROM ${USAGE_EVENTS_FIXED} WHERE kind = 'turn' AND metered = 1 AND cost_usd IS NOT NULL AND ${where}`).get(...args) as { v: number };
      return r.v;
    };
    return {
      dayUsd: sum('day = ?', day),
      monthUsd: sum('day >= ? AND day <= ?', `${monthPrefix}01`, `${monthPrefix}31`),
      chatUsd: sessionId ? sum('session_id = ?', sessionId) : null,
    };
  }

  /**
   * IDX-626: this chat and the local day, from CLI-reported cost only (`cost_source = 'cli'`).
   * A null dollar means nothing was reported. Rows marked estimated are counted as unpriced and never added into a dollar.
   */
  costBar(sessionId: string): UsageCostBar {
    const day = localDay(this.d.now());
    const row = (where: string, arg: string): { usd: number | null; turns: number; unpriced: number; tokens: number | null } => {
      const r = this.d.db.prepare(`SELECT
        SUM(CASE WHEN cost_source = 'cli' THEN cost_usd END) AS usd,
        COUNT(*) AS turns,
        SUM(CASE WHEN cost_source != 'cli' THEN 1 ELSE 0 END) AS unpriced,
        CASE WHEN COUNT(in_total) + COUNT(out) = 0 THEN NULL ELSE COALESCE(SUM(in_total), 0) + COALESCE(SUM(out), 0) END AS tokens
        FROM usage_events WHERE kind = 'turn' AND ${where}`).get(arg) as { usd: number | null; turns: number; unpriced: number | null; tokens: number | null };
      return { usd: typeof r.usd === 'number' ? r.usd : null, turns: r.turns, unpriced: r.unpriced ?? 0, tokens: typeof r.tokens === 'number' ? r.tokens : null };
    };
    const chat = row('session_id = ?', sessionId);
    const today = row('day = ?', day);
    return {
      chatUsd: chat.usd, dayUsd: today.usd,
      chatTurns: chat.turns, dayTurns: today.turns,
      chatUnpriced: chat.unpriced, dayUnpriced: today.unpriced,
      chatTokens: chat.tokens, dayTokens: today.tokens,
    };
  }

  /**
   * IDX-1519: the whole chat's cost so far from the ledger, each reply counted once (the shared cost rule), over every account kind.
   * Null = the chat has ledger rows but none reported a cost; undefined = the ledger holds no turn of this chat (recording off, or none yet).
   * The Supervisor's budget rule reads this.
   */
  chatCost(sessionId: string): number | null | undefined {
    const r = this.d.db.prepare(`SELECT COUNT(*) AS n, SUM(cost_usd) AS usd FROM ${usageEventsFixed(sessionId)} WHERE kind = 'turn' AND session_id = ?`).get(sessionId) as { n: number; usd: number | null };
    if (r.n === 0) return undefined;
    return typeof r.usd === 'number' && r.usd > 0 ? Math.round(r.usd * 1e6) / 1e6 : null;
  }

  /**
   * Ticket 1998: `chatCost` for the supervisor's timer. It returns the last figure and sums again in pages of the primary key, so the thread is
   * never held: one sum over every recorded turn took long on a large or cold database. No figure yet reads as no reported cost.
   */
  chatCostSoon(sessionId: string): number | null | undefined {
    if (!this.#summing.has(sessionId)) {
      this.#summing.add(sessionId);
      void this.#sum(sessionId).catch(() => undefined).finally(() => { this.#summing.delete(sessionId); });
    }
    return this.#soon.get(sessionId);
  }

  readonly #summing = new Set<string>();
  readonly #soon = new Map<string, number | null | undefined>();

  async #sum(sessionId: string): Promise<void> {
    let n = 0;
    let usd = 0;
    let after = '';
    for (;;) {
      await new Promise<void>((r) => { setImmediate(r); });
      if (!this.d.db.open) return;
      const end = (this.d.db.prepare('SELECT id FROM usage_events WHERE id > ? ORDER BY id LIMIT 1 OFFSET ?').get(after, SUM_PAGE - 1) as { id: string } | undefined)?.id;
      const r = this.d.db.prepare(`SELECT COUNT(*) AS n, SUM(cost_usd) AS usd FROM ${usageEventsFixed(sessionId)} WHERE kind = 'turn' AND session_id = ? AND id > ?${end === undefined ? '' : ' AND id <= ?'}`)
        .get(...[sessionId, after, ...(end === undefined ? [] : [end])]) as { n: number; usd: number | null };
      n += r.n;
      usd += r.usd ?? 0;
      if (end === undefined) break;
      after = end;
    }
    this.#soon.set(sessionId, n === 0 ? undefined : usd > 0 ? Math.round(usd * 1e6) / 1e6 : null);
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

  /** IDX-972: the Activity panel's rows (grouped and filtered turns, the period before, the filter menus). Read only. */
  activity(q: ActivityQuery, lean = false): ActivityResult { return queryActivity(this.d.db, q, this.d.now(), lean); }

  /** IDX-972: the same rows as CSV or JSON in the Downloads folder. */
  exportActivity(p: ActivityExportParams, run?: (q: ActivityQuery) => ActivityResult): { path: string; rows: number } { return exportActivity(this.d.db, p.query, p.format, p.filterText, this.d.exportDir(), this.d.now(), run); }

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

  /**
   * IDX-747 P4: per chat, what turns since `sinceMs` used (tokens, cost; NULL when no turn reported one) and, for plan accounts with readings,
   * its estimated points of the weekly window (`attributeShares`). Read-only. A chat with no readings to split gets `sharePercent: null`.
   */
  eaters(sinceMs: number, samples: UsageSamples | undefined, accountId?: string): UsageEaters {
    const turns = this.d.db.prepare(
      `SELECT session_id AS sid, account_id AS acct, cli, ts, in_total AS i, out AS o, cost_usd AS c FROM usage_events
       WHERE kind = 'turn' AND session_id IS NOT NULL AND ts >= @since AND (@acct IS NULL OR account_id = @acct) ORDER BY ts`,
    ).all({ since: sinceMs, acct: accountId ?? null }) as Array<{ sid: string; acct: string | null; cli: string | null; ts: number; i: number | null; o: number | null; c: number | null }>;
    const tokensOf = (t: { i: number | null; o: number | null }): number | null => (t.i === null && t.o === null ? null : (t.i ?? 0) + (t.o ?? 0));
    const accounts = [...new Set(turns.map((t) => t.acct).filter((a): a is string => a !== null))];
    const share = new Map<string, Map<string, number>>(); // account -> session -> points
    const unassigned: UsageEaters['unassigned'] = [];
    for (const a of accounts) {
      const readings = (samples?.list({ accountId: a, sinceMs }) ?? []).filter((r) => r.windowId === USAGE_PAGE.shareWindowId && r.percent !== undefined)
        .map((r) => ({ percent: r.percent!, resetsAt: r.resetsAt, at: r.measuredAt }));
      if (readings.length < 2) continue;
      const mine = turns.filter((t) => t.acct === a).map((t) => ({ sessionId: t.sid, at: t.ts, tokens: tokensOf(t) ?? 0 }));
      const r = attributeShares(readings, mine);
      share.set(a, r.bySession);
      if (r.unassigned > 0) unassigned.push({ accountId: a, percent: r.unassigned });
    }
    const rows = new Map<string, UsageEaters['rows'][number]>();
    for (const t of turns) {
      const key = `${t.sid}\u0000${t.acct ?? ''}`;
      const tok = tokensOf(t);
      const prev = rows.get(key);
      const sh = t.acct ? share.get(t.acct) : undefined;
      rows.set(key, {
        sessionId: t.sid, accountId: t.acct, cli: t.cli, turns: (prev?.turns ?? 0) + 1,
        tokens: tok === null ? prev?.tokens ?? null : (prev?.tokens ?? 0) + tok,
        costUsd: t.c === null ? prev?.costUsd ?? null : (prev?.costUsd ?? 0) + t.c,
        sharePercent: sh ? sh.get(t.sid) ?? 0 : null, lastTs: t.ts,
      });
    }
    return { rows: [...rows.values()].sort((x, y) => (y.sharePercent ?? -1) - (x.sharePercent ?? -1) || (y.tokens ?? -1) - (x.tokens ?? -1)), unassigned };
  }

  private account(profileId: string): { kind: AccountKindId; metered: boolean } | undefined {
    try { return this.d.account?.(profileId); } catch { return undefined; }
  }

  private guard(write: () => void): void {
    try { write(); } catch (err) { this.d.log('usage ledger write failed', err); }
  }
}
