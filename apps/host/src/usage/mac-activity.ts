import { basename } from 'node:path';
import { USAGE_ACTIVITY } from '@idx/protocol/config';
import { localDay, type ActivityQuery, type ActivityResult, type ActivityRow, type ActivityTotals } from '@idx/protocol/observability';
import type { Db } from '../db/database.js';

/**
 * Ticket 1526: the whole-Mac Activity query. It takes the ledger's own answer (chats run in the app) and adds the saved chats the agents wrote
 * outside the app (`mac_files` + `mac_days`), counted once: a saved chat an app chat holds is `held` and left to the ledger. Read only.
 * A figure no saved chat reports stays NULL, never 0; saved chats record no price, so cost is the ledger's alone.
 */

type Row = {
  key: string; cli: string; native_id: string; folder: string | null; last_ts: number; day: string; model: string;
  turns: number | null; replies: number | null; in_total: number | null; cache_read: number | null; cache_write: number | null; out: number | null; reasoning: number | null;
};

const add = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : a + b);

/** Filters only the ledger knows. When one is set, saved chats (which have none of those facts) are left out. */
const ledgerOnly = (q: ActivityQuery): boolean =>
  !!(q.status?.length || q.billing || q.accountId?.length || q.ticket || q.bypassOnly || q.sessionId || (q.minDurationMs ?? 0) > 0 || (q.minCostUsd ?? 0) > 0);

const emptyTotals = (): ActivityTotals => ({ turns: 0, chats: 0, inTotal: null, cacheRead: null, cacheWrite: null, out: null, reasoning: null, costCliUsd: null, unpricedTurns: 0, durationMs: null, errorChats: 0, outsideChats: 0 });

function addTotals(a: ActivityTotals, b: ActivityTotals): ActivityTotals {
  return {
    turns: a.turns + b.turns, chats: a.chats + b.chats, inTotal: add(a.inTotal, b.inTotal), cacheRead: add(a.cacheRead, b.cacheRead), cacheWrite: add(a.cacheWrite, b.cacheWrite),
    out: add(a.out, b.out), reasoning: add(a.reasoning, b.reasoning), costCliUsd: add(a.costCliUsd, b.costCliUsd), unpricedTurns: a.unpricedTurns + b.unpricedTurns,
    durationMs: add(a.durationMs, b.durationMs), errorChats: a.errorChats + b.errorChats, outsideChats: (a.outsideChats ?? 0) + (b.outsideChats ?? 0),
  };
}

class Acc {
  readonly chats = new Set<string>();
  turns = 0; inTotal: number | null = null; cacheRead: number | null = null; cacheWrite: number | null = null; out: number | null = null; reasoning: number | null = null;
  lastTs = 0; model: string | null = null; cli: string | null = null; folder: string | null = null; projectId: string | null = null; label: string | null = null;
  take(r: Row, turns: number): void {
    this.chats.add(r.key);
    this.turns += turns;
    this.inTotal = add(this.inTotal, r.in_total); this.cacheRead = add(this.cacheRead, r.cache_read); this.cacheWrite = add(this.cacheWrite, r.cache_write);
    this.out = add(this.out, r.out); this.reasoning = add(this.reasoning, r.reasoning);
    if (r.last_ts > this.lastTs) this.lastTs = r.last_ts;
    if (r.model && !this.model) this.model = r.model;
  }
  totals(): ActivityTotals {
    return { turns: this.turns, chats: this.chats.size, inTotal: this.inTotal, cacheRead: this.cacheRead, cacheWrite: this.cacheWrite, out: this.out, reasoning: this.reasoning, costCliUsd: null, unpricedTurns: this.turns, durationMs: null, errorChats: 0, outsideChats: this.chats.size };
  }
}

export interface ProjectMap { byPath(folder: string): { id: string; name: string } | undefined }

export type Describe = (cli: string, nativeId: string) => { id: string; title: string } | undefined;

export function queryMacActivity(db: Db, ledger: (q: ActivityQuery) => ActivityResult, projectsIn: ProjectMap, q: ActivityQuery, now: number, describe?: Describe, lean = false): ActivityResult {
  // IDX-1601: a folder is looked up once per question (the host's lookup reads the project list each time, and a question asks it once per saved chat day).
  const seenFolders = new Map<string, { id: string; name: string } | undefined>();
  const projects: ProjectMap = { byPath: (folder) => { if (!seenFolders.has(folder)) seenFolders.set(folder, projectsIn.byPath(folder)); return seenFolders.get(folder); } };
  const until = q.untilMs ?? now + 1;
  const span = Math.max(1, until - q.sinceMs);
  const base = ledger(q);
  const narrowed = ledgerOnly(q);

  const fetch = (since: number, end: number): Row[] => {
    if (narrowed) return [];
    const where = ['f.held = 0', 'd.day >= ?', 'd.day <= ?'];
    const args: Array<string | number> = [localDay(since), localDay(Math.max(since, end - 1))];
    if (q.cli?.length) { where.push(`f.cli IN (${q.cli.map(() => '?').join(', ')})`); args.push(...q.cli); }
    if (q.model?.length) { where.push(`d.model IN (${q.model.map(() => '?').join(', ')})`); args.push(...q.model); }
    let rows = db.prepare(`SELECT f.key, f.cli, f.native_id, f.folder, f.last_ts, d.day, d.model, d.turns, d.replies, d.in_total, d.cache_read, d.cache_write, d.out, d.reasoning
      FROM mac_days d JOIN mac_files f ON f.path = d.path WHERE ${where.join(' AND ')}`).all(...args) as Row[];
    if (q.projectId?.length) {
      const want = new Set(q.projectId);
      rows = rows.filter((r) => want.has(r.folder ? projects.byPath(r.folder)?.id ?? '' : ''));
    }
    return rows;
  };
  const turnsOf = (r: Row, groupBy: ActivityQuery['groupBy']): number => (groupBy === 'model' ? r.replies ?? 0 : r.turns ?? 0);
  const totalsOf = (rows: Row[]): ActivityTotals => { const a = new Acc(); for (const r of rows) a.take(r, r.turns ?? 0); return rows.length === 0 ? emptyTotals() : a.totals(); };

  // IDX-1575: the lean per-agent answer (the "older estimate" line) is summed by the database: one row per agent instead of one object per saved chat day
  // (measured: 120,000 chat days took about 270 ms of the host's one thread as objects, about 100 ms as one grouped statement).
  if (lean && q.groupBy === 'cli' && !narrowed && !q.projectId?.length) return leanByAgent(db, base, q, until);
  const rows = fetch(q.sinceMs, until);
  const prevRows = lean ? [] : fetch(q.sinceMs - span, q.sinceMs);

  // The groups.
  const keyOf = (r: Row): { key: string; label: string | null; projectId?: string | null; projectName?: string | null } => {
    const proj = r.folder ? projects.byPath(r.folder) : undefined;
    switch (q.groupBy) {
      case 'day': return { key: r.day, label: r.day };
      case 'cli': return { key: r.cli, label: null };
      case 'model': return { key: r.model, label: r.model || null };
      case 'account': return { key: '', label: null };
      case 'work': return { key: '', label: null };
      case 'project': return proj ? { key: proj.id, label: proj.name, projectId: proj.id, projectName: proj.name } : r.folder ? { key: `folder:${r.folder}`, label: basename(r.folder), projectId: null, projectName: basename(r.folder) } : { key: '', label: null, projectId: null, projectName: null };
      case 'chat': return { key: `outside:${r.key}`, label: null, projectId: proj?.id ?? null, projectName: proj?.name ?? (r.folder ? basename(r.folder) : null) };
    }
  };
  const groups = new Map<string, { acc: Acc; meta: ReturnType<typeof keyOf> }>();
  for (const r of rows) {
    const m = keyOf(r);
    let g = groups.get(m.key);
    if (!g) { g = { acc: new Acc(), meta: m }; groups.set(m.key, g); }
    g.acc.take(r, turnsOf(r, q.groupBy));
    g.acc.cli ??= r.cli; g.acc.folder ??= r.folder;
  }

  // Merge into the ledger's rows. A ledger row keeps its own label and extras; the outside part adds numbers.
  const out = new Map<string, ActivityRow>(base.rows.map((r) => [r.key, r]));
  for (const [key, g] of groups) {
    const t = g.acc.totals();
    const cur = out.get(key);
    if (cur) {
      const sum = addTotals(cur, t);
      out.set(key, { ...cur, ...sum, lastTs: Math.max(cur.lastTs, g.acc.lastTs) });
    } else {
      out.set(key, {
        ...t, key, label: g.meta.label, lastTs: g.acc.lastTs, outside: true, folder: g.acc.folder,
        ...(q.groupBy === 'chat' || q.groupBy === 'project' ? { projectId: g.meta.projectId ?? null, projectName: g.meta.projectName ?? null } : {}),
        ...(q.groupBy === 'chat' ? { cli: g.acc.cli, status: null, model: g.acc.model } : {}),
      });
    }
  }
  const limit = Math.min(q.limit ?? USAGE_ACTIVITY.rowsMax, USAGE_ACTIVITY.rowsMax);
  const merged = [...out.values()];
  merged.sort(q.groupBy === 'day' ? (a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0) : q.groupBy === 'chat' ? (a, b) => b.lastTs - a.lastTs : (a, b) => (b.out ?? -1) - (a.out ?? -1) || b.turns - a.turns);

  const totals = addTotals(base.totals, totalsOf(rows));
  const prev = base.previous ? addTotals(base.previous, totalsOf(prevRows)) : (() => { const t = totalsOf(prevRows); return t.turns === 0 ? null : t; })();

  // IDX-1575: a lean answer is the merged rows and totals only (the "older estimate" line); the days, filter menus and the not-reported list are not built.
  if (lean) return { ...base, rows: merged.slice(0, limit), rowCount: merged.length, totals, previous: null, days: [], options: { cli: [], project: [], model: [] } };

  // Daily bars: output tokens and turns per day and agent.
  const dayMap = new Map<string, { day: string; cli: string; out: number | null; turns: number; costCliUsd: number | null }>(base.days.map((d) => [`${d.day}|${d.cli}`, { ...d }]));
  for (const r of rows) {
    const k = `${r.day}|${r.cli}`;
    const d = dayMap.get(k) ?? { day: r.day, cli: r.cli, out: null, turns: 0, costCliUsd: null };
    d.out = add(d.out, r.out); d.turns += r.turns ?? 0;
    dayMap.set(k, d);
  }
  const days = [...dayMap.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.cli < b.cli ? -1 : 1));

  // Filter menus: everything the ledger or the saved chats have.
  const cliSet = new Set(base.options.cli);
  for (const r of db.prepare('SELECT DISTINCT cli FROM mac_files WHERE held = 0 LIMIT 100').all() as Array<{ cli: string }>) cliSet.add(r.cli);
  const modelSet = new Set(base.options.model);
  for (const r of db.prepare(`SELECT DISTINCT model FROM mac_days WHERE model != '' LIMIT 200`).all() as Array<{ model: string }>) modelSet.add(r.model);
  const projectList = [...base.options.project];
  const seen = new Set(projectList.map((p) => p.id));
  for (const r of db.prepare('SELECT DISTINCT folder FROM mac_files WHERE held = 0 AND folder IS NOT NULL LIMIT 400').all() as Array<{ folder: string }>) {
    const p = projects.byPath(r.folder);
    if (p && !seen.has(p.id)) { seen.add(p.id); projectList.push({ id: p.id, name: p.name }); }
  }

  // What is not reported, by agent (saved chats with no token figure at all).
  const withoutTokens: Record<string, number> = {};
  if (!narrowed) {
    const per = new Map<string, boolean>();
    const cliOf = new Map<string, string>();
    for (const r of rows) { cliOf.set(r.key, r.cli); per.set(r.key, (per.get(r.key) ?? false) || r.out !== null || r.in_total !== null); }
    for (const [k, has] of per) if (!has) { const c = cliOf.get(k)!; withoutTokens[c] = (withoutTokens[c] ?? 0) + 1; }
  }
  return {
    ...base, rows: merged.slice(0, limit).map((r) => {
      // A saved chat row names itself from Past chats (title) and carries the id the reader opens; the title is never stored here.
      if (q.groupBy !== 'chat' || r.outside !== true || !r.key.startsWith('outside:')) return r;
      const at = r.key.indexOf(':', 'outside:'.length);
      const d = describe?.(r.key.slice('outside:'.length, at), r.key.slice(at + 1));
      return d ? { ...r, label: d.title, openId: d.id } : r;
    }), rowCount: merged.length, totals, previous: prev, days,
    options: { cli: [...cliSet].sort(), project: projectList, model: [...modelSet].sort() },
    mac: { outsideChats: totalsOf(rows).chats, withoutTokens },
  };
}

/** The lean whole-Mac answer by agent: the ledger's rows plus one grouped read of the saved chats (never `held` ones, which the ledger counts). Same figures as the full path. */
function leanByAgent(db: Db, base: ActivityResult, q: ActivityQuery, until: number): ActivityResult {
  const where = ['f.held = 0', 'd.day >= ?', 'd.day <= ?'];
  const args: Array<string | number> = [localDay(q.sinceMs), localDay(Math.max(q.sinceMs, until - 1))];
  if (q.cli?.length) { where.push(`f.cli IN (${q.cli.map(() => '?').join(', ')})`); args.push(...q.cli); }
  if (q.model?.length) { where.push(`d.model IN (${q.model.map(() => '?').join(', ')})`); args.push(...q.model); }
  const got = db.prepare(`SELECT f.cli AS cli, COUNT(DISTINCT f.key) AS chats, SUM(d.turns) AS turns, SUM(d.in_total) AS in_total, SUM(d.cache_read) AS cache_read, SUM(d.cache_write) AS cache_write,
      SUM(d.out) AS out, SUM(d.reasoning) AS reasoning, MAX(f.last_ts) AS last_ts
    FROM mac_days d JOIN mac_files f ON f.path = d.path WHERE ${where.join(' AND ')} GROUP BY f.cli`).all(...args) as Array<{ cli: string; chats: number; turns: number | null; in_total: number | null; cache_read: number | null; cache_write: number | null; out: number | null; reasoning: number | null; last_ts: number }>;
  const out = new Map<string, ActivityRow>(base.rows.map((r) => [r.key, r]));
  let saved = emptyTotals();
  for (const r of got) {
    const t: ActivityTotals = { turns: r.turns ?? 0, chats: r.chats, inTotal: r.in_total, cacheRead: r.cache_read, cacheWrite: r.cache_write, out: r.out, reasoning: r.reasoning, costCliUsd: null, unpricedTurns: r.turns ?? 0, durationMs: null, errorChats: 0, outsideChats: r.chats };
    saved = addTotals(saved, t);
    const cur = out.get(r.cli);
    if (cur) out.set(r.cli, { ...cur, ...addTotals(cur, t), lastTs: Math.max(cur.lastTs, r.last_ts) });
    else out.set(r.cli, { ...t, key: r.cli, label: null, lastTs: r.last_ts, outside: true, folder: null });
  }
  const limit = Math.min(q.limit ?? USAGE_ACTIVITY.rowsMax, USAGE_ACTIVITY.rowsMax);
  const merged = [...out.values()].sort((a, b) => (b.out ?? -1) - (a.out ?? -1) || b.turns - a.turns);
  return { ...base, rows: merged.slice(0, limit), rowCount: merged.length, totals: got.length === 0 ? base.totals : addTotals(base.totals, saved), previous: null, days: [], options: { cli: [], project: [], model: [] } };
}
