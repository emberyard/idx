import { estimateMicros, USAGE_LEDGER_STORE, USAGE_PRICES, type PriceFlag } from '@idx/protocol/config-usage-ledger';
import { localDay } from '@idx/protocol/observability';
import type { UsageTotals, UsageTotalsGroup, UsageTotalsParams } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { rollupMarkEmpty } from './usage-rollup.js';

/**
 * IDX-1595: the lasting per-reply usage record (`usage_messages`), the source of truth for "how much did AI use". One row per model reply,
 * kept by a stable dedupe key, so a reply that is written on several lines, read again from a file, resumed, copied or seen live AND in a file
 * counts ONCE. Tokens are facts (null = not reported, never 0); the dollar figure is a list-price ESTIMATE from the dated table, recomputed
 * from the tokens, never a bill. Ids and numbers only: no text, titles or paths. Recording follows the one `usageTracking` switch.
 * A write that fails is logged and dropped: the ledger must never break a chat.
 */

export interface MessageRowInput {
  /** The stable dedupe key (`claude:<message id>`, `app:<agent>:<message id>`, or a hash of agent + file + position). */
  key: string;
  ts: number;
  agent: string;
  accountId?: string | null | undefined;
  plan?: string | null | undefined;
  model?: string | null | undefined;
  inTokens?: number | null | undefined;
  outTokens?: number | null | undefined;
  cacheWriteTokens?: number | null | undefined;
  cacheWrite1hTokens?: number | null | undefined;
  cacheReadTokens?: number | null | undefined;
  source: 'app' | 'file';
  chatId?: string | null | undefined;
  outsideKey?: string | null | undefined;
  projectId?: string | null | undefined;
  workItemId?: string | null | undefined;
  role?: 'main' | 'helper' | undefined;
  helperId?: string | null | undefined;
  /** The tokens are a whole turn's, helpers included (an agent that reports no per-reply detail). */
  includesHelpers?: boolean | undefined;
}

interface Row {
  id: number; dedupe_key: string; ts: number; day: string; agent: string; account_id: string | null; plan: string | null; model: string | null;
  in_tokens: number | null; out_tokens: number | null; cache_write_tokens: number | null; cache_write_1h_tokens: number | null; cache_read_tokens: number | null;
  source: 'app' | 'file'; chat_id: string | null; outside_key: string | null; project_id: string | null; work_item_id: string | null;
  role: 'main' | 'helper'; helper_id: string | null; includes_helpers: number;
}

export interface MessageLedgerDeps {
  db: Db;
  now: () => number;
  /** The one `usageTracking` switch. */
  enabled: () => boolean;
  log: (msg: string, err?: unknown) => void;
}

const nn = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
const yieldTurn = (): Promise<void> => new Promise((r) => { setImmediate(r); });

const COLS = 'dedupe_key, ts, day, agent, account_id, plan, model, in_tokens, out_tokens, cache_write_tokens, cache_write_1h_tokens, cache_read_tokens, source, chat_id, outside_key, project_id, work_item_id, role, helper_id, includes_helpers, est_micros, price_version, price_flag, first_seen_at';

export class MessageLedger {
  #lastLiveAt: number | null = null;
  #revision = 0;
  /** IDX-1676: counts the deletions (a drop of whole-turn rows, a reset): the health totals below are only ever extended while this has not moved. */
  #deletes = 0;
  #healthCache: { deletes: number; top: number; src: Map<'app' | 'file', number>; agents: Map<string, { rows: number; last: number | null }> } | null = null;
  readonly #find;
  readonly #insert;
  readonly #update;
  #dropTurns: ReturnType<MessageLedgerDeps['db']['prepare']> | null = null;

  constructor(private readonly d: MessageLedgerDeps) {
    this.#find = d.db.prepare('SELECT * FROM usage_messages WHERE dedupe_key = ?');
    this.#insert = d.db.prepare(`INSERT INTO usage_messages (${COLS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    this.#update = d.db.prepare(`UPDATE usage_messages SET model = ?, in_tokens = ?, out_tokens = ?, cache_write_tokens = ?, cache_write_1h_tokens = ?, cache_read_tokens = ?,
      account_id = ?, plan = ?, chat_id = ?, outside_key = ?, project_id = ?, work_item_id = ?, role = ?, helper_id = ?, includes_helpers = ?,
      est_micros = ?, price_version = ?, price_flag = ? WHERE id = ?`);
  }

  enabled(): boolean { return this.d.enabled(); }

  /**
   * Writes replies, each once. A key already held MERGES: the figures of the line with the larger output win (a streamed reply's early lines carry a
   * placeholder output; the finished one carries the real count), the first source and time stay, and a link the row lacked (chat, project, account,
   * model) is filled from the new line. Returns how many rows were new. The caller keeps batches small (one transaction each).
   */
  upsertMany(rows: readonly MessageRowInput[]): number {
    if (!this.enabled() || rows.length === 0) return 0;
    let added = 0;
    try {
      this.d.db.transaction(() => { for (const r of rows) if (this.#one(r)) added++; })();
      this.#revision++;
      if (rows.some((r) => r.source === 'app')) this.#lastLiveAt = this.d.now();
    } catch (e) { this.d.log('usage messages: write failed', e); }
    return added;
  }

  upsert(r: MessageRowInput): boolean { return this.upsertMany([r]) > 0; }

  #one(r: MessageRowInput): boolean {
    const have = this.#find.get(r.key) as Row | undefined;
    const t = {
      model: r.model ?? null, in: nn(r.inTokens), out: nn(r.outTokens), cw: nn(r.cacheWriteTokens), cw1: nn(r.cacheWrite1hTokens), cr: nn(r.cacheReadTokens),
    };
    if (!have) {
      const day = localDay(r.ts);
      const p = estimateMicros({ model: t.model, day, in: t.in, out: t.out, cacheWrite: t.cw, cacheWrite1h: t.cw1, cacheRead: t.cr, wholeTurn: r.includesHelpers });
      this.#insert.run(r.key, r.ts, day, r.agent, r.accountId ?? null, r.plan ?? null, t.model, t.in, t.out, t.cw, t.cw1, t.cr, r.source,
        r.chatId ?? null, r.outsideKey ?? null, r.projectId ?? null, r.workItemId ?? null, r.role ?? 'main', r.helperId ?? null, r.includesHelpers ? 1 : 0,
        p.micros, p.version, p.flag, this.d.now());
      return true;
    }
    // The finished entry wins: the larger output (a streamed reply's early lines carry a placeholder). A tie keeps what is held.
    const wins = (t.out ?? -1) > (have.out_tokens ?? -1);
    const m = wins ? t : { model: have.model, in: have.in_tokens, out: have.out_tokens, cw: have.cache_write_tokens, cw1: have.cache_write_1h_tokens, cr: have.cache_read_tokens };
    const model = m.model ?? t.model ?? have.model;
    const merged = {
      model, in: m.in, out: m.out, cw: m.cw, cw1: m.cw1, cr: m.cr,
      account: have.account_id ?? r.accountId ?? null, plan: have.plan ?? r.plan ?? null, chat: have.chat_id ?? r.chatId ?? null,
      outside: have.outside_key ?? r.outsideKey ?? null, project: have.project_id ?? r.projectId ?? null, work: have.work_item_id ?? r.workItemId ?? null,
      role: have.role === 'helper' || r.role === 'helper' ? 'helper' : 'main', helper: have.helper_id ?? r.helperId ?? null,
      inc: have.includes_helpers === 1 && r.includesHelpers !== false ? 1 : r.includesHelpers ? 1 : have.includes_helpers,
    };
    const unchanged = !wins && merged.model === have.model && merged.account === have.account_id && merged.plan === have.plan && merged.chat === have.chat_id
      && merged.outside === have.outside_key && merged.project === have.project_id && merged.work === have.work_item_id && merged.role === have.role
      && merged.helper === have.helper_id && merged.inc === have.includes_helpers;
    if (unchanged) return false;
    const p = estimateMicros({ model: merged.model, day: have.day, in: merged.in, out: merged.out, cacheWrite: merged.cw, cacheWrite1h: merged.cw1, cacheRead: merged.cr, wholeTurn: merged.inc === 1 });
    this.#update.run(merged.model, merged.in, merged.out, merged.cw, merged.cw1, merged.cr, merged.account, merged.plan, merged.chat, merged.outside, merged.project,
      merged.work, merged.role, merged.helper, merged.inc, p.micros, p.version, p.flag, have.id);
    return false;
  }

  /**
   * A Claude reply's whole-turn row (an agent that reported no per-reply detail) is dropped once the file reader holds that chat's per-reply rows up
   * to the same time, so the turn is not counted twice. Only rows written as whole-turn rows (`includes_helpers = 1`, source app) go.
   */
  dropTurnRows(chatId: string, upToTs: number): number {
    // Found by the key's own index (`:` to `;` is the prefix): the table holds 100,000s of rows and only a few whole-turn ones. The `+` keeps the chat index out.
    this.#dropTurns ??= this.d.db.prepare("DELETE FROM usage_messages WHERE dedupe_key >= 'app:claude-turn:' AND dedupe_key < 'app:claude-turn;' AND +chat_id = ? AND +source = 'app' AND includes_helpers = 1 AND +ts <= ?");
    try {
      const { changes } = this.#dropTurns.run(chatId, upToTs);
      if (changes > 0) { this.#revision++; this.#deletes++; } // nothing gone: the totals held in memory stay good
      return changes;
    } catch { return 0; }
  }

  /**
   * Prices again the replies with an id in (lo, hi] that hold another price version: only the estimate, its version and its flag change, never
   * a token. The rollup's triggers carry the change into its sums. Returns how many rows changed version.
   */
  reprice(lo: number, hi: number): number {
    const rows = this.d.db.prepare('SELECT * FROM usage_messages WHERE id > ? AND id <= ? AND price_version IS NOT ?').all(lo, hi, USAGE_PRICES.version) as Row[];
    if (rows.length === 0) return 0;
    const set = this.d.db.prepare('UPDATE usage_messages SET est_micros = ?, price_version = ?, price_flag = ? WHERE id = ?');
    this.d.db.transaction(() => {
      for (const r of rows) {
        const p = estimateMicros({ model: r.model, day: r.day, in: r.in_tokens, out: r.out_tokens, cacheWrite: r.cache_write_tokens, cacheWrite1h: r.cache_write_1h_tokens, cacheRead: r.cache_read_tokens, wholeTurn: r.includes_helpers === 1 });
        set.run(p.micros, p.version, p.flag, r.id);
      }
    })();
    this.#revision++;
    return rows.length;
  }

  /** Counts every write and reset; a kept answer is valid only while this has not moved. */
  revision(): number { return this.#revision; }

  get db(): Db { return this.d.db; }

  count(): number { return (this.d.db.prepare('SELECT COUNT(*) AS n FROM usage_messages').get() as { n: number }).n; }

  lastLiveAt(): number | null { return this.#lastLiveAt; }

  /** Deletes every row, in small pieces so the host's thread is never held. The archive and the file cursors stay. */
  async reset(): Promise<number> {
    let n = 0;
    this.#revision++; this.#deletes++; this.#healthCache = null;
    rollupMarkEmpty(this.d.db); // IDX-1622: the rollup is emptied first and the triggers ignore the rows going; the fill brings it back for whatever is written meanwhile
    const del = this.d.db.prepare('DELETE FROM usage_messages WHERE id IN (SELECT id FROM usage_messages LIMIT ?)');
    for (;;) {
      const c = del.run(5000).changes;
      n += c;
      if (c < 5000) break;
      await yieldTurn();
    }
    return n;
  }

  /** Every row as JSON lines (ids and numbers only), written in pieces by `write`. Returns the row count. */
  async exportRows(write: (chunk: string) => Promise<void> | void): Promise<number> {
    const page = this.d.db.prepare('SELECT * FROM usage_messages WHERE id > ? ORDER BY id LIMIT 5000');
    let after = 0;
    let n = 0;
    for (;;) {
      const rows = page.all(after) as Array<Row & Record<string, unknown>>;
      if (rows.length === 0) break;
      await write(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
      n += rows.length;
      after = rows[rows.length - 1]!.id;
      await yieldTurn();
    }
    return n;
  }

  /**
   * Totals over a time range, grouped by agent, account, model, project, work item, day or month. Read in slices of replies (each a few
   * milliseconds, a pause between) so a year of rows never holds the host's thread. A figure no reply reported is null, never 0.
   */
  async totals(p: UsageTotalsParams): Promise<UsageTotals> {
    // INDEXED BY: without table statistics SQLite chooses a plan that is 80 times slower on a large table (measured: 64 s against 0.8 s for 750,000 rows).
    const slice = 2_000;
    const key = ((): string => {
      switch (p.groupBy) {
        case 'agent': return 'agent';
        case 'account': return 'account_id';
        case 'model': return 'model';
        case 'project': return 'project_id';
        case 'day': return 'day';
        case 'month': return "substr(day, 1, 7)";
        case 'work': return 'COALESCE(work_item_id, (SELECT c.work_item_id FROM work_item_chats c WHERE c.session_id = usage_messages.chat_id ORDER BY (c.role = \'owner\') DESC LIMIT 1))';
      }
    })();
    const where = ['(@agent IS NULL OR agent = @agent)', '(@acct IS NULL OR account_id = @acct)', '(@proj IS NULL OR project_id = @proj)', '(@role IS NULL OR role = @role)'].join(' AND ');
    const agg = `SUM(CASE WHEN in_tokens IS NOT NULL OR out_tokens IS NOT NULL OR cache_write_tokens IS NOT NULL OR cache_read_tokens IS NOT NULL THEN 1 ELSE 0 END) AS tracked,
      COUNT(*) AS replies, SUM(in_tokens) AS i, SUM(out_tokens) AS o, SUM(cache_write_tokens) AS cw, SUM(cache_read_tokens) AS cr, SUM(est_micros) AS est,
      SUM(CASE WHEN est_micros IS NULL THEN 1 ELSE 0 END) AS unpriced, SUM(CASE WHEN price_flag = 'floor' THEN 1 ELSE 0 END) AS flr, SUM(includes_helpers) AS inc`;
    const stmt = this.d.db.prepare(`SELECT ${key} AS k, ${agg} FROM usage_messages INDEXED BY usage_messages_ts WHERE ${where} AND ts >= @from AND ts < @to GROUP BY k`);
    const edge = this.d.db.prepare(`SELECT ts FROM usage_messages INDEXED BY usage_messages_ts WHERE ${where} AND ts >= @from AND ts < @hi ORDER BY ts LIMIT 1 OFFSET @skip`);
    const args = { hi: p.to, agent: p.agent ?? null, acct: p.accountId ?? null, proj: p.projectId ?? null, role: p.role ?? null };
    type Acc = { replies: number; tracked: number; i: number | null; o: number | null; cw: number | null; cr: number | null; est: number | null; unpriced: number; flr: number; inc: number };
    const blank = (): Acc => ({ replies: 0, tracked: 0, i: null, o: null, cw: null, cr: null, est: null, unpriced: 0, flr: 0, inc: 0 });
    const add = (a: number | null, b: unknown): number | null => (typeof b === 'number' ? (a ?? 0) + b : a);
    const merge = (acc: Acc, r: Record<string, unknown>): void => {
      acc.replies += Number(r['replies']); acc.tracked += Number(r['tracked'] ?? 0);
      acc.i = add(acc.i, r['i']); acc.o = add(acc.o, r['o']); acc.cw = add(acc.cw, r['cw']); acc.cr = add(acc.cr, r['cr']); acc.est = add(acc.est, r['est']);
      acc.unpriced += Number(r['unpriced'] ?? 0); acc.flr += Number(r['flr'] ?? 0); acc.inc += Number(r['inc'] ?? 0);
    };
    const groups = new Map<string | null, Acc>();
    const all = blank();
    let from = p.from;
    for (;;) {
      // The next slice ends where the `slice`th reply after `from` begins (several replies may share a millisecond: the edge reply starts the next slice).
      const e = edge.get({ ...args, from, skip: slice }) as { ts: number } | undefined;
      const to = e && e.ts > from ? e.ts : p.to;
      for (const r of stmt.all({ ...args, from, to }) as Array<Record<string, unknown>>) {
        const k = (r['k'] as string | null) ?? null;
        let g = groups.get(k);
        if (!g) { g = blank(); groups.set(k, g); }
        merge(g, r);
        merge(all, r);
      }
      if (to >= p.to) break;
      from = to;
      await yieldTurn();
    }
    const out = (k: string | null, a: Acc): UsageTotalsGroup => ({
      key: k, replies: a.replies, tracked: a.tracked, notReported: a.replies - a.tracked, inputTokens: a.i, outputTokens: a.o, cacheWriteTokens: a.cw, cacheReadTokens: a.cr,
      estimateUsd: a.est === null ? null : Math.round(a.est) / 1e6, unpriced: a.unpriced, floor: a.flr, includesHelpers: a.inc,
    });
    const list = [...groups.entries()].sort((x, y) => y[1].replies - x[1].replies || String(x[0]).localeCompare(String(y[0])));
    const keep = p.groupBy === 'day' || p.groupBy === 'month' ? list.sort((x, y) => String(x[0]).localeCompare(String(y[0]))) : list;
    return {
      from: p.from, to: p.to, groupBy: p.groupBy,
      groups: keep.slice(0, USAGE_LEDGER_STORE.maxGroups).map(([k, a]) => out(k, a)), all: out(null, all),
      truncated: keep.length > USAGE_LEDGER_STORE.maxGroups, priceVersion: USAGE_PRICES.version, generatedAt: this.d.now(),
    };
  }

  /** Rows by source and by agent, and the first and last row times. Counted in slices of row ids (a few milliseconds each, a pause between), so a large ledger is never one long scan. */
  async health(): Promise<{ rows: number; bySource: Array<{ source: 'app' | 'file'; rows: number }>; byAgent: Array<{ agent: string; rows: number; last: number | null }>; firstRowAt: number | null; lastLiveRowAt: number | null }> {
    const top = (this.d.db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM usage_messages').get() as { m: number }).m;
    const part = this.d.db.prepare('SELECT agent, source, COUNT(*) AS n, MAX(ts) AS last FROM usage_messages WHERE id > ? AND id <= ? GROUP BY agent, source');
    // IDX-1676: a full read of every reply cost 0.7 s at 750,000 rows on every Activity / Diagnostics open. Rows only ever get added (a row's agent, source and time never
    // change; the two deleting paths bump `#deletes`), so the totals up to the last id read are kept and only the newer ids are read. Any deletion starts over.
    const kept = this.#healthCache;
    const reuse = kept !== null && kept.deletes === this.#deletes && kept.top <= top ? kept : null;
    const src = new Map<'app' | 'file', number>(reuse?.src);
    const agents = new Map<string, { rows: number; last: number | null }>();
    for (const [k, v] of reuse?.agents ?? []) agents.set(k, { ...v });
    const deletes = this.#deletes;
    const step = 20_000;
    for (let lo = reuse?.top ?? 0; lo < top; lo += step) {
      for (const r of part.all(lo, Math.min(lo + step, top)) as Array<{ agent: string; source: 'app' | 'file'; n: number; last: number | null }>) {
        src.set(r.source, (src.get(r.source) ?? 0) + r.n);
        const a = agents.get(r.agent) ?? { rows: 0, last: null };
        a.rows += r.n;
        a.last = r.last === null ? a.last : Math.max(a.last ?? 0, r.last);
        agents.set(r.agent, a);
      }
      await yieldTurn();
    }
    // Only a read that no deletion overlapped is kept (a drop during the awaits above means the totals may include rows that are gone).
    if (deletes === this.#deletes) this.#healthCache = { deletes, top, src: new Map(src), agents: new Map([...agents].map(([k, v]) => [k, { ...v }])) };
    const first = this.d.db.prepare('SELECT MIN(ts) AS t FROM usage_messages').get() as { t: number | null };
    const liveRow = this.d.db.prepare("SELECT MAX(first_seen_at) AS t FROM usage_messages WHERE source = 'app'").get() as { t: number | null }; // covered by usage_messages_source
    const bySource = [...src.entries()].map(([source, rows]) => ({ source, rows }));
    const byAgent = [...agents.entries()].map(([agent, a]) => ({ agent, rows: a.rows, last: a.last })).sort((x, y) => y.rows - x.rows);
    return { rows: bySource.reduce((n, r) => n + r.rows, 0), bySource, byAgent, firstRowAt: first.t, lastLiveRowAt: this.#lastLiveAt ?? liveRow.t };
  }

  /** Names a price flag in words (for a row the page shows). */
  static flagWords(f: PriceFlag | null): string | null {
    switch (f) {
      case 'unknown_model': return USAGE_LEDGER_STORE.copy.unknownModel;
      case 'before_price_date': return USAGE_LEDGER_STORE.copy.beforePriceDate;
      case 'floor': return USAGE_LEDGER_STORE.copy.floor;
      case 'family_estimate': return USAGE_LEDGER_STORE.copy.familyEstimate;
      default: return null;
    }
  }
}
