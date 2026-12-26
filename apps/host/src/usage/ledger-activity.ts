import { priceRowsFor, USAGE_LEDGER_STORE, USAGE_PRICES } from '@idx/protocol/config-usage-ledger';
import type { ActivityQuery, ActivityResult, ActivityRow, ActivityTotals } from '@idx/protocol/observability';
import type { UsageLedgerActivity, UsageLedgerActivityParams } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';
import { rollupReady } from './usage-rollup.js';

/**
 * IDX-1595: the Activity > Usage tab's one question over the per-reply ledger (`usage_messages`): grouped rows, totals, per-day bars and what the ledger
 * covers, for a date range. Each reply is one row, so a reply written on several lines is counted once (the older `usage_events` source does not do that).
 * Read only and parameterised only. The range is read in slices of replies (a statement of a few milliseconds, then a turn given back to the event
 * loop), through the `ts` index, so a lifetime of 750,000 replies never holds the host's thread. A figure no reply reported is null, never 0.
 */

const S = USAGE_LEDGER_STORE.activity;
const yieldTurn = (): Promise<void> => new Promise((r) => { setImmediate(r); });

export interface LedgerActivityDeps {
  db: Db;
  now: () => number;
  /** Is this account pay-per-token? Unknown = not metered (a list-price estimate is never a bill on a plan). */
  metered?: ((accountId: string) => boolean | undefined) | undefined;
  /** The older source (`usage_events`, plus the whole-Mac saved chats for scope `mac`), asked only for the part the ledger does not cover. */
  older?: ((q: ActivityQuery) => ActivityResult) | undefined;
  /** A saved chat outside the app: its Past chats id and title, when the reader has met it. */
  describeOutside?: ((agent: string, nativeId: string) => { id: string; title: string } | undefined) | undefined;
  /** IDX-1622: false reads every reply (tests compare the two; the answer must be the same). Default: the rollup when it is complete and the range holds the whole ledger. */
  rollup?: boolean | undefined;
}

type Num = number | null;
const add = (a: Num, b: unknown): Num => (typeof b === 'number' ? (a ?? 0) + b : a);

interface Acc {
  replies: number; tracked: number; i: Num; o: Num; cw: Num; cr: Num; est: Num; unpriced: number;
  chats: Set<string>; lastTs: number; project: string | null; agent: string | null; model: string | null; outside: boolean;
}
const blank = (): Acc => ({ replies: 0, tracked: 0, i: null, o: null, cw: null, cr: null, est: null, unpriced: 0, chats: new Set(), lastTs: 0, project: null, agent: null, model: null, outside: false });

/** Local midnight of a `YYYY-MM-DD` day. */
const dayStart = (day: string): number => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : Number.NaN; };

const KEY: Record<(typeof USAGE_LEDGER_STORE.activityGroups)[number], string> = {
  account: 'account_id',
  cli: 'agent',
  model: 'model',
  project: 'project_id',
  chat: CHAT_KEY(),
  work: "COALESCE(work_item_id, (SELECT c.work_item_id FROM work_item_chats c WHERE c.session_id = usage_messages.chat_id ORDER BY (c.role = 'owner') DESC LIMIT 1))",
};
function CHAT_KEY(): string { return "COALESCE(chat_id, CASE WHEN outside_key IS NULL THEN NULL ELSE 'outside:' || outside_key END)"; }

const list = (v: readonly string[] | undefined): { on: number; json: string; none: number } => ({
  on: v && v.length > 0 ? 1 : 0, json: JSON.stringify((v ?? []).filter((x) => x !== '')), none: v?.includes('') ? 1 : 0,
});

export async function ledgerActivity(d: LedgerActivityDeps, p: UsageLedgerActivityParams): Promise<UsageLedgerActivity> {
  const limit = Math.min(p.limit ?? S.rowsDefault, 1000);
  const key = KEY[p.groupBy];
  const mac = p.scope === 'mac';
  const f = { cli: list(p.cli), proj: list(p.projectId), model: list(p.model), acct: list(p.accountId) };
  // The filters read through json_each, so no value is ever put into the SQL text. Scope `app` = chats run in the app (a reply with a chat id).
  const where = `(@app = 0 OR chat_id IS NOT NULL)
    AND (@cliOn = 0 OR agent IN (SELECT value FROM json_each(@cli)))
    AND (@projOn = 0 OR project_id IN (SELECT value FROM json_each(@proj)) OR (@projNone = 1 AND project_id IS NULL))
    AND (@modelOn = 0 OR model IN (SELECT value FROM json_each(@model)) OR (@modelNone = 1 AND model IS NULL))
    AND (@acctOn = 0 OR account_id IN (SELECT value FROM json_each(@acct)) OR (@acctNone = 1 AND account_id IS NULL))`;
  const args = {
    app: mac ? 0 : 1,
    cliOn: f.cli.on, cli: f.cli.json, projOn: f.proj.on, proj: f.proj.json, projNone: f.proj.none,
    modelOn: f.model.on, model: f.model.json, modelNone: f.model.none, acctOn: f.acct.on, acct: f.acct.json, acctNone: f.acct.none,
  };
  // INDEXED BY: without table statistics SQLite picks a plan that is 80 times slower on a large table (see MessageLedger.totals). Exactly ONE lower bound on
  // `ts` per statement (`@from`): a second one (the whole range's start) makes SQLite seek to the range start every slice, which is quadratic (measured 10 s for 600,000 replies).
  const stmt = d.db.prepare(`SELECT ${key} AS k, ${CHAT_KEY()} AS ck, account_id AS acct, agent, day, MAX(ts) AS last, MAX(project_id) AS pj, MAX(model) AS md, MAX(outside_key) AS ok,
      COUNT(*) AS replies, SUM(CASE WHEN in_tokens IS NOT NULL OR out_tokens IS NOT NULL OR cache_write_tokens IS NOT NULL OR cache_read_tokens IS NOT NULL THEN 1 ELSE 0 END) AS tracked,
      SUM(in_tokens) AS i, SUM(out_tokens) AS o, SUM(cache_write_tokens) AS cw, SUM(cache_read_tokens) AS cr, SUM(est_micros) AS est,
      SUM(CASE WHEN est_micros IS NULL THEN 1 ELSE 0 END) AS unpriced, SUM(CASE WHEN price_flag = 'family_estimate' AND est_micros IS NOT NULL THEN 1 ELSE 0 END) AS guessed
    FROM usage_messages INDEXED BY usage_messages_ts WHERE ${where} AND ts >= @from AND ts < @to GROUP BY k, ck, acct, agent, day`);
  const edge = d.db.prepare(`SELECT ts FROM usage_messages INDEXED BY usage_messages_ts WHERE ${where} AND ts >= @from AND ts < @end ORDER BY ts LIMIT 1 OFFSET @skip`);

  const groups = new Map<string, Acc>();
  const all = blank();
  const agents = new Map<string, { replies: number; tracked: number }>();
  const days = new Map<string, { day: string; cli: string; out: Num; turns: number; est: Num }>();
  const accounts = new Map<string | null, number>();
  let guessedReplies = 0;
  let firstDay: string | null = null;
  let lastDay: string | null = null;

  const takeGroup = (r: Record<string, unknown>): void => {
    const gk = (r['k'] as string | null) ?? '';
    let g = groups.get(gk);
    if (!g) { g = blank(); groups.set(gk, g); }
    const n = Number(r['replies']);
    const tracked = Number(r['tracked'] ?? 0);
    guessedReplies += Number(r['guessed'] ?? 0);
    for (const a of [g, all]) {
      a.replies += n; a.tracked += tracked; a.i = add(a.i, r['i']); a.o = add(a.o, r['o']); a.cw = add(a.cw, r['cw']); a.cr = add(a.cr, r['cr']); a.est = add(a.est, r['est']);
      a.unpriced += Number(r['unpriced'] ?? 0);
      if (typeof r['ck'] === 'string') a.chats.add(r['ck']);
    }
    const last = Number(r['last']);
    if (last > g.lastTs) { g.lastTs = last; g.model = (r['md'] as string | null) ?? g.model; }
    g.project ??= (r['pj'] as string | null) ?? null;
    g.agent ??= String(r['agent']);
    if (typeof r['ck'] === 'string' && (r['ck'] as string).startsWith('outside:')) g.outside = true;
    const ag = String(r['agent']);
    const as = agents.get(ag) ?? { replies: 0, tracked: 0 };
    as.replies += n; as.tracked += tracked; agents.set(ag, as);
    const ak = (r['acct'] as string | null) ?? null;
    accounts.set(ak, (accounts.get(ak) ?? 0) + n);
  };
  const takeDay = (day: string, ag: string, out: unknown, n: number, est: unknown): void => {
    const dk = `${day}|${ag}`;
    const dd = days.get(dk) ?? { day, cli: ag, out: null, turns: 0, est: null };
    dd.out = add(dd.out, out); dd.turns += n; dd.est = add(dd.est, est);
    days.set(dk, dd);
    if (firstDay === null || day < firstDay) firstDay = day;
    if (lastDay === null || day > lastDay) lastDay = day;
  };
  const takeRaw = (r: Record<string, unknown>): void => { takeGroup(r); takeDay(String(r['day']), String(r['agent']), r['o'], Number(r['replies']), r['est']); };

  // IDX-1622: the rollup answers a range that holds the whole ledger (Lifetime) once it is complete; every other range reads the replies themselves.
  const firstTs = (d.db.prepare('SELECT MIN(ts) AS t FROM usage_messages').get() as { t: number | null }).t;
  const useRollup = d.rollup !== false && firstTs !== null && p.from <= firstTs && rollupReady(d.db)
    && d.db.prepare('SELECT 1 AS x FROM usage_messages INDEXED BY usage_messages_ts WHERE ts >= ? LIMIT 1').get(p.to) === undefined;
  if (useRollup) await readRollup(d.db, args, p.groupBy, takeGroup, takeDay);

  let from = p.from;
  for (; !useRollup;) {
    // The next slice ends where the `sliceReplies`th reply after `from` begins (replies may share a millisecond: the edge reply starts the next slice).
    const e = edge.get({ ...args, from, end: p.to, skip: S.sliceReplies }) as { ts: number } | undefined;
    const to = e && e.ts > from ? e.ts : p.to;
    for (const r of stmt.all({ ...args, from, to }) as Array<Record<string, unknown>>) takeRaw(r);
    if (to >= p.to) break;
    from = to;
    await yieldTurn();
  }

  const totals = (a: Acc): ActivityTotals => {
    const inTotal = a.i === null && a.cw === null && a.cr === null ? null : (a.i ?? 0) + (a.cw ?? 0) + (a.cr ?? 0);
    return {
      turns: a.replies, chats: a.chats.size, inTotal, cacheRead: a.cr, cacheWrite: a.cw, out: a.o, reasoning: null,
      costCliUsd: a.est === null ? null : Math.round(a.est) / 1e6, unpricedTurns: a.unpriced, durationMs: null, errorChats: 0,
    };
  };

  // The biggest groups first (by what they wrote, then by replies); the list is cut at `limit`, the totals are not.
  const ordered = [...groups.entries()].sort((x, y) => (y[1].o ?? -1) - (x[1].o ?? -1) || y[1].replies - x[1].replies || x[0].localeCompare(y[0]));
  const shown = ordered.slice(0, limit);
  const names = labelsFor(d.db, p.groupBy, shown.map(([k]) => k));
  const rows: ActivityRow[] = shown.map(([k, a]) => {
    const meta = names.get(k);
    const row: ActivityRow = { ...totals(a), key: k, label: meta?.label ?? null, lastTs: a.lastTs };
    if (p.groupBy === 'project') { row.projectId = k === '' ? null : k; row.projectName = meta?.label ?? null; }
    if (p.groupBy === 'chat') {
      row.projectId = meta?.projectId ?? a.project; row.projectName = meta?.projectName ?? null; row.cli = a.agent; row.model = a.model; row.status = meta?.status ?? null;
      if (k.startsWith('outside:')) {
        row.outside = true;
        const [agent, ...rest] = k.slice('outside:'.length).split(':');
        const hit = agent && rest.length > 0 ? d.describeOutside?.(agent, rest.join(':')) : undefined;
        if (hit) { row.label = hit.title; row.openId = hit.id; }
      }
    }
    return row;
  });
  const dayRows = [...days.values()].sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : x.cli < y.cli ? -1 : x.cli > y.cli ? 1 : 0))
    .map((x) => ({ day: x.day, cli: x.cli, out: x.out, turns: x.turns, costCliUsd: x.est === null ? null : Math.round(x.est) / 1e6 }));

  let planReplies = 0;
  let meteredReplies = 0;
  for (const [id, n] of accounts) { if (id !== null && d.metered?.(id) === true) meteredReplies += n; else planReplies += n; }

  const first = firstTs;
  const firstLedgerDay = first === null ? null : (d.db.prepare('SELECT day FROM usage_messages INDEXED BY usage_messages_ts WHERE ts = ? LIMIT 1').get(first) as { day: string } | undefined)?.day ?? null;
  const cut = firstLedgerDay === null ? Number.NaN : dayStart(firstLedgerDay);
  const notRecordedBefore = firstLedgerDay !== null && p.from < cut ? firstLedgerDay : null;
  const notReportedBy = [...agents.entries()].filter(([, a]) => a.replies > 0 && a.tracked === 0).map(([a]) => a).sort();
  const older = olderOf(d, p, { cut, hasLedger: first !== null, agentsHere: new Set(agents.keys()) });

  return {
    rows, rowCount: ordered.length, totals: totals(all), previous: null, days: dayRows, options: { cli: [], project: [], model: [] },
    coverage: { rows: all.replies, since: firstLedgerDay, imported: 0 },
    ledger: {
      from: p.from, to: p.to, firstRowAt: first, coveredFrom: firstDay, coveredTo: lastDay, notRecordedBefore, notReportedBy, planReplies, meteredReplies, guessedReplies,
      older, priceVersion: USAGE_PRICES.version, generatedAt: d.now(), truncated: ordered.length > limit,
    },
  };
}

/** The same filters as the replies' own, over the rollup's columns (a null dimension is stored as ''). */
const ROLLUP_WHERE = `(@app = 0 OR app = 1)
    AND (@cliOn = 0 OR agent IN (SELECT value FROM json_each(@cli)))
    AND (@projOn = 0 OR project_id IN (SELECT value FROM json_each(@proj)) OR (@projNone = 1 AND project_id = ''))
    AND (@modelOn = 0 OR model IN (SELECT value FROM json_each(@model)) OR (@modelNone = 1 AND model = ''))
    AND (@acctOn = 0 OR account_id IN (SELECT value FROM json_each(@acct)) OR (@acctNone = 1 AND account_id = ''))`;

const ROLLUP_KEY: Record<(typeof USAGE_LEDGER_STORE.activityGroups)[number], string> = {
  account: 'account_id',
  cli: 'agent',
  model: 'model',
  project: 'project_id',
  chat: 'chat_key',
  work: "COALESCE(NULLIF(work_item_id, ''), (SELECT c.work_item_id FROM work_item_chats c WHERE c.session_id = usage_rollup_chat.chat_key ORDER BY (c.role = 'owner') DESC LIMIT 1), '')",
};

const nz = (n: unknown, sum: unknown): number | null => (Number(n) > 0 ? Number(sum) : null);
const empty = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/**
 * IDX-1622: the whole-ledger question from the rollup: the groups (and distinct chats) from `usage_rollup_chat`, the per-day bars from `usage_rollup_day`.
 * Read in pages (a few thousand rows, then a turn back to the event loop). The rows it hands over are shaped like the replies' own, so the one builder
 * after it is shared and the two ways give the same answer (tested).
 */
async function readRollup(
  db: Db, args: Record<string, unknown>, groupBy: UsageLedgerActivityParams['groupBy'],
  takeGroup: (r: Record<string, unknown>) => void, takeDay: (day: string, agent: string, out: unknown, n: number, est: unknown) => void,
): Promise<void> {
  const R = USAGE_LEDGER_STORE.rollup;
  const page = db.prepare(`SELECT ${ROLLUP_KEY[groupBy]} AS k, chat_key, agent, account_id, model, project_id, work_item_id, replies, tracked, n_in, s_in, n_out, s_out, n_cw, s_cw, n_cr, s_cr, n_est, s_est, unpriced, last_ts
    FROM usage_rollup_chat WHERE ${ROLLUP_WHERE} AND (chat_key, agent, account_id, model, project_id, work_item_id) > (@a, @b, @c, @d, @e, @f)
    ORDER BY chat_key, agent, account_id, model, project_id, work_item_id LIMIT @n`);
  let cur = ['', '', '', '', '', ''];
  for (;;) {
    const rows = page.all({ ...args, a: cur[0], b: cur[1], c: cur[2], d: cur[3], e: cur[4], f: cur[5], n: R.pageRows }) as Array<Record<string, unknown>>;
    for (const r of rows) {
      takeGroup({
        k: r['k'], ck: empty(r['chat_key']), acct: empty(r['account_id']), agent: r['agent'], last: r['last_ts'], pj: empty(r['project_id']), md: empty(r['model']),
        replies: r['replies'], tracked: r['tracked'], i: nz(r['n_in'], r['s_in']), o: nz(r['n_out'], r['s_out']), cw: nz(r['n_cw'], r['s_cw']), cr: nz(r['n_cr'], r['s_cr']),
        est: nz(r['n_est'], r['s_est']), unpriced: r['unpriced'], guessed: priceRowsFor(empty(r['model'])).guessed ? r['n_est'] : 0,
      });
    }
    if (rows.length < R.pageRows) break;
    const l = rows[rows.length - 1]!;
    cur = [l['chat_key'], l['agent'], l['account_id'], l['model'], l['project_id'], l['work_item_id']] as string[];
    await yieldTurn();
  }
  // The days, a month of them at a time (the table is ordered by day).
  const span = db.prepare('SELECT MIN(day) AS a, MAX(day) AS b FROM usage_rollup_day').get() as { a: string | null; b: string | null };
  if (span.a === null || span.b === null) return;
  const dayStmt = db.prepare(`SELECT day, agent, SUM(replies) AS replies, SUM(n_out) AS n_out, SUM(s_out) AS s_out, SUM(n_est) AS n_est, SUM(s_est) AS s_est
    FROM usage_rollup_day WHERE ${ROLLUP_WHERE} AND day >= @lo AND day < @hi GROUP BY day, agent`);
  let y = Number(span.a.slice(0, 4));
  let m = Number(span.a.slice(5, 7));
  const endKey = span.b.slice(0, 7);
  for (;;) {
    const mk = `${y}-${String(m).padStart(2, '0')}`;
    const ny = m === 12 ? y + 1 : y;
    const nm = m === 12 ? 1 : m + 1;
    for (const r of dayStmt.all({ ...args, lo: `${mk}-01`, hi: `${ny}-${String(nm).padStart(2, '0')}-01` }) as Array<Record<string, unknown>>) {
      takeDay(String(r['day']), String(r['agent']), nz(r['n_out'], r['s_out']), Number(r['replies']), nz(r['n_est'], r['s_est']));
    }
    if (mk >= endKey) break;
    y = ny; m = nm;
    await yieldTurn();
  }
}

/**
 * What only the older source holds: the part of the range before the ledger began, plus every agent the ledger holds no reply of in the range.
 * It may count a reply more than once (the reason it is shown on its own line and never added to the ledger's figures).
 */
function olderOf(d: LedgerActivityDeps, p: UsageLedgerActivityParams, h: { cut: number; hasLedger: boolean; agentsHere: Set<string> }): UsageLedgerActivity['ledger']['older'] {
  if (!d.older) return null;
  const base = (since: number, until: number): ActivityQuery => ({
    sinceMs: since, untilMs: until, groupBy: 'cli', scope: p.scope ?? 'app', limit: 100,
    ...(p.cli?.length ? { cli: p.cli } : {}), ...(p.projectId?.length ? { projectId: p.projectId } : {}), ...(p.model?.length ? { model: p.model } : {}), ...(p.accountId?.length ? { accountId: p.accountId } : {}),
  });
  let replies = 0; let chats = 0; let out: Num = null; let est: Num = null; let until: number | null = null;
  const agents = new Set<string>();
  const take = (rows: readonly ActivityRow[]): void => {
    for (const r of rows) {
      if (r.turns === 0) continue;
      replies += r.turns; chats += r.chats; out = add(out, r.out); est = add(est, r.costCliUsd); agents.add(r.key);
    }
  };
  try {
    // Before the ledger began (the whole range when it holds nothing).
    const end = h.hasLedger ? Math.min(p.to, h.cut) : p.to;
    if (end > p.from) { take(d.older(base(p.from, end)).rows); until = end; }
    // After it began: only agents the ledger holds no reply of, so nothing is counted in both places.
    const start = h.hasLedger ? Math.max(p.from, h.cut) : p.to;
    if (p.to > start) take(d.older(base(start, p.to)).rows.filter((r) => !h.agentsHere.has(r.key)));
  } catch { return null; }
  return replies === 0 ? null : { until, replies, chats, out, estimateUsd: est, agents: [...agents].sort() };
}

type Label = { label: string | null; projectId?: string | null; projectName?: string | null; status?: string | null };

/** Names for the groups on show, by indexed lookups of those keys only (never a scan of the ledger). */
function labelsFor(db: Db, groupBy: UsageLedgerActivityParams['groupBy'], keys: readonly string[]): Map<string, Label> {
  const out = new Map<string, Label>();
  const ids = keys.filter((k) => k !== '' && !k.startsWith('outside:'));
  if (ids.length === 0 || groupBy === 'cli' || groupBy === 'model') return out;
  const json = JSON.stringify(ids.slice(0, S.labelsMax));
  const sql = {
    account: 'SELECT id, label AS l FROM profiles WHERE id IN (SELECT value FROM json_each(?))',
    project: 'SELECT id, name AS l FROM projects WHERE id IN (SELECT value FROM json_each(?))',
    work: 'SELECT id, title AS l FROM work_items WHERE id IN (SELECT value FROM json_each(?))',
    chat: 'SELECT s.id AS id, s.title AS l, s.project_id AS pid, p.name AS pname, s.status AS st FROM sessions s LEFT JOIN projects p ON p.id = s.project_id WHERE s.id IN (SELECT value FROM json_each(?))',
  }[groupBy];
  try {
    for (const r of db.prepare(sql).all(json) as Array<{ id: string; l: string | null; pid?: string | null; pname?: string | null; st?: string | null }>) {
      out.set(r.id, groupBy === 'chat' ? { label: r.l, projectId: r.pid ?? null, projectName: r.pname ?? null, status: r.st ?? null } : { label: r.l });
    }
  } catch { /* a missing table (a very old database) leaves the keys unnamed */ }
  return out;
}
