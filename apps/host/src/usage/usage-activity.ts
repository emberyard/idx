import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_PERMISSIONS, MAC_ACTIVITY, USAGE_ACTIVITY, USAGE_LEDGER } from '@idx/protocol/config';
import type { ActivityGroupBy, ActivityQuery, ActivityResult, ActivityRow, ActivityTotals } from '@idx/protocol/observability';
import type { Db } from '../db/database.js';
import { fixedEvents } from './usage-cost-cache.js';

/**
 * IDX-972: what the usage ledger's turns used, grouped and filtered. Read only, parameterised only (no value is ever put into the SQL text),
 * and nothing is invented: a figure no turn reported stays NULL, never 0. A chat's state and mode are what they are now (the ledger keeps
 * none per turn), and the numbers cover chats run in the app only.
 */

// ticket 1547: the reply-time sum leaves out impossible values (see USAGE_LEDGER.maxTurnMs); a row without a measured time adds nothing.
const SUM = (col: string): string => `SUM(e.${col})`;
const TOTAL_COLUMNS = `
  COUNT(*) AS turns,
  COUNT(DISTINCT e.session_id) AS chats,
  ${SUM('in_total')} AS in_total, ${SUM('cache_read')} AS cache_read, ${SUM('cache_write')} AS cache_write, ${SUM('out')} AS out, ${SUM('reasoning')} AS reasoning,
  SUM(CASE WHEN e.cost_source = 'cli' THEN e.cost_usd END) AS cost_cli,
  SUM(e.cost_source != 'cli') AS unpriced,
  SUM(CASE WHEN e.duration_ms BETWEEN 0 AND ${Math.trunc(USAGE_LEDGER.maxTurnMs)} THEN e.duration_ms END) AS duration_ms,
  COUNT(DISTINCT CASE WHEN s.status = 'error' THEN e.session_id END) AS error_chats`;
// ticket 1602: the thread of work a chat belongs to (work list): one row per chat (the newest-named item when a chat is linked to several), joined only when the question groups by it.
const LEAN_COLUMNS = TOTAL_COLUMNS.replace(/,\s*COUNT\(DISTINCT CASE WHEN s\.status = 'error' THEN e\.session_id END\) AS error_chats/, '');
const WORK_JOIN = ` LEFT JOIN (SELECT c.session_id AS session_id, MAX(c.work_item_id) AS item_id FROM work_item_chats c GROUP BY c.session_id) wm ON wm.session_id = e.session_id LEFT JOIN work_items wi ON wi.id = wm.item_id`;
const fromOf = (events: string, withWork = false): string => `FROM ${events} e LEFT JOIN sessions s ON s.id = e.session_id LEFT JOIN projects p ON p.id = e.project_id LEFT JOIN profiles pr ON pr.id = e.account_id${withWork ? WORK_JOIN : ''}`;

type Param = string | number;
interface Where { sql: string; args: Param[] }

const marks = (n: number): string => Array.from({ length: n }, () => '?').join(', ');

/** The filters shared by every query; `withCost` leaves the chat-cost rule out (it is built on top of the rest). */
function where(q: ActivityQuery, since: number, until: number, withCost: boolean, FROM: string): Where {
  const parts = [`e.kind = 'turn'`, 'e.ts >= ?', 'e.ts < ?'];
  const args: Param[] = [since, until];
  // '' stands for "unknown" (a NULL column), so a chip for it still works.
  const anyOf = (col: string, list: readonly string[] | undefined): void => {
    if (!list || list.length === 0) return;
    const known = list.filter((v) => v !== '');
    const unknown = known.length !== list.length;
    const bits: string[] = [];
    if (known.length > 0) { bits.push(`${col} IN (${marks(known.length)})`); args.push(...known); }
    if (unknown) bits.push(`${col} IS NULL`);
    parts.push(`(${bits.join(' OR ')})`);
  };
  anyOf('e.cli', q.cli);
  anyOf('e.project_id', q.projectId);
  anyOf('e.model', q.model);
  anyOf('e.account_id', q.accountId);
  if (q.status && q.status.length > 0) { parts.push(`s.status IN (${marks(q.status.length)})`); args.push(...q.status); }
  if (q.billing) parts.push(q.billing === 'metered' ? 'e.metered = 1' : 'e.metered = 0');
  if (q.minDurationMs !== undefined && q.minDurationMs > 0) { parts.push('e.duration_ms >= ?'); args.push(q.minDurationMs); }
  if (q.ticket) { parts.push('e.ticket_key = ?'); args.push(q.ticket); }
  if (q.bypassOnly) parts.push(`s.permission_mode = 'bypass'`);
  if (q.sessionId) { parts.push('e.session_id = ?'); args.push(q.sessionId); }
  if (withCost && q.minCostUsd !== undefined && q.minCostUsd > 0) {
    const inner = where(q, since, until, false, FROM);
    parts.push(`e.session_id IN (SELECT e.session_id ${FROM} WHERE ${inner.sql} AND e.session_id IS NOT NULL GROUP BY e.session_id HAVING SUM(CASE WHEN e.cost_source = 'cli' THEN e.cost_usd END) >= ?)`);
    args.push(...inner.args, q.minCostUsd);
  }
  return { sql: parts.join(' AND '), args };
}

const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const count = (v: unknown): number => (typeof v === 'number' ? v : 0);

function totalsOf(r: Record<string, unknown>): ActivityTotals {
  return {
    turns: count(r['turns']), chats: count(r['chats']), inTotal: num(r['in_total']), cacheRead: num(r['cache_read']), cacheWrite: num(r['cache_write']),
    out: num(r['out']), reasoning: num(r['reasoning']), costCliUsd: num(r['cost_cli']), unpricedTurns: count(r['unpriced']), durationMs: num(r['duration_ms']),
    errorChats: count(r['error_chats']),
  };
}

/** One clock: the local calendar day the ledger stored when the turn was written (`localDay(ts)`, also in the import migration). It is a plain indexed column, so grouping by it needs no per-row date maths. */
const LOCAL_DAY = 'e.day';

const GROUP: Record<ActivityGroupBy, { key: string; label: string }> = {
  day: { key: LOCAL_DAY, label: LOCAL_DAY },
  cli: { key: `COALESCE(e.cli, '')`, label: 'e.cli' },
  project: { key: `COALESCE(e.project_id, '')`, label: 'p.name' },
  model: { key: `COALESCE(e.model, '')`, label: 'e.model' },
  chat: { key: `COALESCE(e.session_id, '')`, label: 's.title' },
  account: { key: `COALESCE(e.account_id, '')`, label: 'pr.label' },
  work: { key: `COALESCE(wm.item_id, '')`, label: 'wi.title' },
};

/**
 * IDX-1575: `lean` answers only the grouped rows (one statement). The "older estimate" line under the Usage tab needs nothing else, and the full answer
 * (totals, the period before, the days, the filter menus) costs about five times as much on a large ledger, all on the host's one thread.
 */
export function queryActivity(db: Db, q: ActivityQuery, now: number, lean = false): ActivityResult {
  const until = q.untilMs ?? now + 1;
  const span = Math.max(1, until - q.sinceMs);
  // IDX-1601: corrected costs made once, not read from every message per statement.
  // IDX-1575: a lean answer by agent joins nothing the question does not name (the chat's state only when a filter asks for it): about half the time at 200,000 turns.
  const FROM = lean && q.groupBy === 'cli' ? `FROM ${fixedEvents(db)} e${q.status?.length || q.bypassOnly ? ' LEFT JOIN sessions s ON s.id = e.session_id' : ''}` : fromOf(fixedEvents(db), q.groupBy === 'work');
  const w = where(q, q.sinceMs, until, true, FROM);
  const g = GROUP[q.groupBy];
  const limit = Math.min(q.limit ?? USAGE_ACTIVITY.rowsMax, USAGE_ACTIVITY.rowsMax);
  const order = q.groupBy === 'day' ? 'gkey DESC' : q.groupBy === 'chat' ? 'last_ts DESC' : 'out DESC, turns DESC';
  const extra = q.groupBy === 'chat' || q.groupBy === 'project'
    ? `, MAX(e.project_id) AS project_id, MAX(p.name) AS project_name, MAX(e.cli) AS cli_one, MAX(s.status) AS status_one, MAX(e.model) AS model_one`
    : q.groupBy === 'cli' || q.groupBy === 'model' ? `, MAX(e.model) AS model_one` : '';
  const grouped = db.prepare(`SELECT ${g.key} AS gkey, ${g.label} AS label, MAX(e.ts) AS last_ts, ${lean && q.groupBy === 'cli' ? LEAN_COLUMNS : TOTAL_COLUMNS}${extra} ${FROM} WHERE ${w.sql} GROUP BY gkey ORDER BY ${order}`).all(...w.args) as Array<Record<string, unknown>>;
  const rows: ActivityRow[] = grouped.slice(0, limit).map((r) => ({
    ...totalsOf(r), key: String(r['gkey'] ?? ''), label: typeof r['label'] === 'string' && r['label'] !== '' ? r['label'] : null, lastTs: count(r['last_ts']),
    ...(q.groupBy === 'chat' || q.groupBy === 'project' ? { projectId: (r['project_id'] as string | null) ?? null, projectName: (r['project_name'] as string | null) ?? null } : {}),
    ...(q.groupBy === 'chat' ? { cli: (r['cli_one'] as string | null) ?? null, status: (r['status_one'] as string | null) ?? null, model: (r['model_one'] as string | null) ?? null } : {}),
  }));
  if (lean) return { ...emptyActivity(), rows, rowCount: grouped.length, totals: sumTotals(grouped.map((r) => ({ ...totalsOf(r), key: '', label: null, lastTs: 0 }))) };
  const totals = totalsOf(db.prepare(`SELECT ${TOTAL_COLUMNS} ${FROM} WHERE ${w.sql}`).get(...w.args) as Record<string, unknown>);
  const pw = where(q, q.sinceMs - span, q.sinceMs, true, FROM);
  const prev = totalsOf(db.prepare(`SELECT ${TOTAL_COLUMNS} ${FROM} WHERE ${pw.sql}`).get(...pw.args) as Record<string, unknown>);
  const days = (db.prepare(`SELECT ${LOCAL_DAY} AS day, COALESCE(e.cli, '') AS cli, ${SUM('out')} AS out, COUNT(*) AS turns, SUM(CASE WHEN e.cost_source = 'cli' THEN e.cost_usd END) AS cost_cli ${FROM} WHERE ${w.sql} GROUP BY ${LOCAL_DAY}, cli ORDER BY day, cli`).all(...w.args) as Array<Record<string, unknown>>)
    .map((r) => ({ day: String(r['day']), cli: String(r['cli']), out: num(r['out']), turns: count(r['turns']), costCliUsd: num(r['cost_cli']) }));
  const options = {
    cli: (db.prepare(`SELECT DISTINCT COALESCE(cli, '') AS v FROM usage_events WHERE kind = 'turn' ORDER BY v LIMIT 100`).all() as Array<{ v: string }>).map((r) => r.v),
    project: (db.prepare(`SELECT DISTINCT COALESCE(e.project_id, '') AS id, p.name AS name ${FROM} WHERE e.kind = 'turn' ORDER BY p.name LIMIT 200`).all() as Array<{ id: string; name: string | null }>),
    model: (db.prepare(`SELECT DISTINCT COALESCE(model, '') AS v FROM usage_events WHERE kind = 'turn' ORDER BY v LIMIT 200`).all() as Array<{ v: string }>).map((r) => r.v),
  };
  const cov = db.prepare(`SELECT COUNT(*) AS n, MIN(day) AS since, SUM(origin = 'import') AS imported FROM usage_events WHERE kind = 'turn'`).get() as { n: number; since: string | null; imported: number | null };
  return {
    rows, rowCount: grouped.length, totals, previous: prev.turns === 0 ? null : prev, days, options,
    coverage: { rows: cov.n, since: cov.since, imported: cov.imported ?? 0 },
  };
}

const CSV_COLUMNS = ['label', 'key', 'project', 'cli', 'model', 'state_now', 'turns', 'chats', 'input_tokens', 'cache_read_tokens', 'cache_write_tokens', 'output_tokens', 'reasoning_tokens', 'cost_cli_usd', 'turns_without_cost', 'working_ms', 'chats_with_errors', 'last_turn'] as const;

/** One CSV cell. A cell that starts with = + - @ is prefixed so a spreadsheet does not run it as a formula. */
export function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const oneLine = (s: string): string => s.replace(/[\r\n]+/g, ' ').slice(0, USAGE_ACTIVITY.filterTextMax);

function exportRow(r: ActivityRow): Array<string | number | null | undefined> {
  return [r.label, r.key, r.projectName, r.cli, r.model, r.status, r.turns, r.chats, r.inTotal, r.cacheRead, r.cacheWrite, r.out, r.reasoning, r.costCliUsd, r.unpricedTurns, r.durationMs, r.errorChats, r.lastTs ? new Date(r.lastTs).toISOString() : null];
}

/** Writes the rows (all of them) for a query to `dir`. The first two lines say the filter and what the numbers cover. */
export function exportActivity(db: Db, q: ActivityQuery, format: 'csv' | 'json', filterText: string, dir: string, now: number, run?: (q: ActivityQuery) => ActivityResult): { path: string; rows: number } {
  const res = run ? run({ ...q, limit: USAGE_ACTIVITY.rowsMax }) : queryActivity(db, { ...q, limit: USAGE_ACTIVITY.rowsMax }, now);
  // Ticket 1526: a whole-Mac export says so in its first lines.
  const scope = res.mac ? MAC_ACTIVITY.copy.scopeMac : res.coverage.imported > 0 ? USAGE_ACTIVITY.copy.scopeWithImports : USAGE_ACTIVITY.copy.scope;
  mkdirSync(dir, { recursive: true });
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-').slice(0, USAGE_ACTIVITY.stampChars);
  const path = join(dir, `${USAGE_ACTIVITY.exportFilePrefix}-${q.groupBy}-${stamp}.${format}`);
  const text = format === 'csv'
    ? [`# Filter: ${oneLine(filterText)}`, `# Covers: ${scope}`, CSV_COLUMNS.join(','), ...res.rows.map((r) => exportRow(r).map(csvCell).join(','))].join('\n') + '\n'
    : JSON.stringify({ schema: 1, exportedAt: now, filter: oneLine(filterText), covers: scope, groupBy: q.groupBy, query: q, totals: res.totals, rows: res.rows }, null, 1);
  writeFileSync(path, text, { mode: DATA_PERMISSIONS.fileMode });
  return { path, rows: res.rows.length };
}

/** The totals of grouped rows (a lean answer: the groups are every group, so their sum is the whole). A figure no group reported stays null. */
function sumTotals(rows: readonly ActivityRow[]): ActivityTotals {
  const add = (a: number | null, b: number | null): number | null => (b === null ? a : (a ?? 0) + b);
  return rows.reduce<ActivityTotals>((t, r) => ({ ...t, turns: t.turns + r.turns, chats: t.chats + r.chats, inTotal: add(t.inTotal, r.inTotal), out: add(t.out, r.out), costCliUsd: add(t.costCliUsd, r.costCliUsd), unpricedTurns: t.unpricedTurns + r.unpricedTurns }), { ...NO_TOTALS });
}

const NO_TOTALS: ActivityTotals = { turns: 0, chats: 0, inTotal: null, cacheRead: null, cacheWrite: null, out: null, reasoning: null, costCliUsd: null, unpricedTurns: 0, durationMs: null, errorChats: 0 };
/** The answer when the ledger is not running: nothing to count. */
export const emptyActivity = (): ActivityResult => ({ rows: [], rowCount: 0, totals: NO_TOTALS, previous: null, days: [], options: { cli: [], project: [], model: [] }, coverage: { rows: 0, since: null, imported: 0 } });
