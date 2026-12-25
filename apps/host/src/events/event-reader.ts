import { existsSync, readFileSync, statSync } from 'node:fs';
import { EVENT_FEED } from '@idx/protocol/config-event-feed';
import { cleanEvent, commandKind, relativePath, safeName, type FeedEvent } from '@idx/protocol/event-feed';
import { localDay } from '@idx/protocol/observability';
import { section } from '../health/loop-watch.js';
import type { Db } from '../db/database.js';
import { USAGE_EVENTS_FIXED } from '../usage/usage-cost-fixed.js';

export interface EventReaderDeps {
  db: Db;
  /** The approvals log (`approvals.jsonl`): who answered (you, the phone, the app's own rules) and the risk level. Missing = unknown. */
  approvalsFile?: string | undefined;
  /** The error records (`diagnostics/errors.jsonl`). Missing = no error lines. */
  errorsFile?: string | undefined;
}

/** A line plus its time in ms (the writer files it under the local day of that time). */
export interface TimedEvent { ms: number; event: FeedEvent }

interface Ids { projectId: string | null; chatId: string | null; cli: string | null; accountId: string | null }
type IdsOf = (sessionId: string | null) => Ids;
type Push = (ms: number, raw: Record<string, unknown>) => void;
interface ChatRow { id: string; project_id: string | null; profile_id: string | null; kind: string | null; path: string | null; copy: string | null; created_at: number | null }

interface ToolUse { ts: number; name: unknown; cmd: unknown; fp: unknown }
interface ToolRow extends ToolUse { sid: string; t: string; pid: unknown; err: unknown }
type Row = Record<string, unknown>;
/** The rows of the three large sources, read ahead in slices (ticket 2007). */
export interface CollectedRecords { turns: Row[]; spans: Row[]; approvals: Row[] }
/** Rows of a source looked at per step. A permission row carries the whole request, so fewer of them. */
const STEP = { spans: 500, approvals: 100 };
const DAY_MS = 86_400_000;

/** `top`: the newest stored row when the gathering began (rows stored since are read by the next pass). */
export interface CollectedTools { from: number; top: number; rows: ReadonlyMap<string, ToolRow[]> }
type ApprovalLog = Map<string, { outcome: string; via?: string; level?: string }>;

const iso = (ms: number): string => new Date(ms).toISOString();
const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const s = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/**
 * IDX-1716: builds feed lines from the records the app already keeps, for events whose time falls in [from, to). Read-only and
 * deterministic: the same records give the same lines with the same ids, so the writer can append only what is new and a reader can
 * de-duplicate by id. Each source names its fields explicitly; message text, tool input and output, prompts and titles are never
 * selected (a shell command and a file path are read only to classify the call and to make a project-relative path).
 */
export class EventReader {
  constructor(private readonly d: EventReaderDeps) {}

  /** `afterRow` (IDX-1900): tool calls only from the messages stored after this row, plus the calls earlier reads left waiting for their result. */
  read(from: number, to: number, toolsFrom: number = from, afterRow: number | null = null, collected?: CollectedTools, records?: CollectedRecords): TimedEvent[] {
    const chats = this.chats();
    const out: TimedEvent[] = [];
    const push: Push = (ms, raw) => {
      if (ms < from || ms >= to) return;
      const e = cleanEvent({ ...raw, ts: iso(ms) });
      if (e) out.push({ ms, event: e });
    };
    const ids: IdsOf = (sessionId) => {
      const c = sessionId ? chats.get(sessionId) : undefined;
      return { projectId: c?.project_id ?? null, chatId: sessionId, cli: c?.kind ?? null, accountId: c?.profile_id ?? null };
    };
    const got = records ?? drain(this.collectRecords(from, to));
    this.turns(got.turns, push);
    this.spans(got.spans, push, ids, chats);
    this.approvals(got.approvals, push, ids);
    this.tools(Math.max(from, toolsFrom), to, push, ids, chats, afterRow, collected);
    this.jobs(from, to, push, ids);
    this.limits(from, to, push, ids);
    this.errors(from, to, push, ids);
    out.sort((a, b) => a.ms - b.ms || (a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0));
    return out;
  }

  /** The newest stored message (its row number; a later message always has a higher one). */
  topRow(): number { return Number((this.d.db.prepare('SELECT max(rowid) AS r FROM messages').get() as { r: number | null }).r ?? 0); }

  private chats(): Map<string, ChatRow> {
    const rows = this.d.db.prepare(`SELECT s.id, s.project_id, s.profile_id, s.kind, p.path, c.path AS copy, s.created_at
      FROM sessions s LEFT JOIN projects p ON p.id = s.project_id LEFT JOIN chat_copies c ON c.session_id = s.id`).all() as ChatRow[];
    return new Map(rows.map((r) => [r.id, r]));
  }

  /**
   * Turns, time spans and approvals of [from, to), a small piece per step, so the caller can let the engine breathe in between (read whole they
   * held it for seconds on a cold file). Turns go a day at a time over the day index (a day either side, for a changed time zone); spans and
   * approvals have no index on their time, so their tables are walked by key.
   */
  *collectRecords(from: number, to: number): Generator<void, CollectedRecords> {
    const out: CollectedRecords = { turns: [], spans: [], approvals: [] };
    const turns = this.d.db.prepare(`SELECT id, ts, cli, model, account_id, in_total, cache_read, cache_write, out, reasoning, calls, cost_usd, cost_source,
      duration_ms, session_id, project_id, ticket_key FROM ${USAGE_EVENTS_FIXED} WHERE kind = 'turn' AND day = ? AND ts >= ? AND ts < ?`);
    const days = new Set<string>();
    for (let at = from - DAY_MS; at < to + DAY_MS; at += DAY_MS / 2) days.add(localDay(Math.min(at, to + DAY_MS)));
    days.add(localDay(to + DAY_MS));
    for (const day of days) {
      for (const r of section('event feed: turns', () => turns.all(day, from, to)) as Row[]) out.turns.push(r);
      yield;
    }
    // Spans are keyed by a text id (no row number): each step ends at the id `STEP.spans` further on.
    const edge = this.d.db.prepare('SELECT id FROM time_spans WHERE id > ? ORDER BY id LIMIT 1 OFFSET ?');
    const spanCols = 'SELECT id, kind, start_ts, end_ts, project_id, session_id, cli, ticket_key, basis, cause, end_cause FROM time_spans';
    const spanWhere = "end_ts IS NOT NULL AND end_ts >= ? AND end_ts < ? AND kind IN ('agent', 'wait', 'gap')";
    const spans = this.d.db.prepare(`${spanCols} WHERE id > ? AND id <= ? AND ${spanWhere}`);
    const lastSpans = this.d.db.prepare(`${spanCols} WHERE id > ? AND ${spanWhere}`);
    for (let lo: string | null = ''; lo !== null;) {
      const after: string = lo;
      lo = section('event feed: time spans', () => {
        const next = (edge.get(after, STEP.spans - 1) as { id: string } | undefined)?.id ?? null;
        for (const r of (next === null ? lastSpans.all(after, from, to) : spans.all(after, next, from, to)) as Row[]) out.spans.push(r);
        return next;
      });
      yield;
    }
    const top = Number((this.d.db.prepare('SELECT max(rowid) AS r FROM permissions').get() as { r: number | null }).r ?? 0);
    const perms = this.d.db.prepare('SELECT id, session_id, tool, resolved_as, ts FROM permissions WHERE rowid > ? AND rowid <= ? AND +ts >= ? AND +ts < ?');
    for (let lo = 0; lo < top; lo += STEP.approvals) {
      for (const r of section('event feed: approvals', () => perms.all(lo, lo + STEP.approvals, from, to)) as Row[]) out.approvals.push(r);
      yield;
    }
    return out;
  }

  /** Usage ledger: one line per reply, cost by the shared cost rule (each reply counted once). */
  private turns(rows: Row[], push: Push): void {
    for (const r of rows) {
      const cost = n(r.cost_usd);
      push(Number(r.ts), {
        id: String(r.id), kind: 'turn', projectId: s(r.project_id), chatId: s(r.session_id), cli: s(r.cli), accountId: s(r.account_id),
        model: safeName(r.model), ticket: s(r.ticket_key), tokensIn: n(r.in_total), tokensOut: n(r.out), cacheRead: n(r.cache_read), cacheWrite: n(r.cache_write),
        reasoning: n(r.reasoning), calls: n(r.calls), costUsd: cost !== null && cost > 0 ? cost : null, costSource: cost !== null && cost > 0 ? s(r.cost_source) : 'none', durationMs: n(r.duration_ms),
      });
    }
  }

  /** Time ledger: closed agent-working spans, waits on the person, and the stretches the app was not running. Focus is never a line. */
  private spans(rows: Row[], push: Push, ids: IdsOf, chats: Map<string, ChatRow>): void {
    for (const r of rows) {
      const start = Number(r.start_ts);
      const end = Number(r.end_ts);
      const sid = s(r.session_id);
      const base = { ...ids(sid), projectId: s(r.project_id) ?? ids(sid).projectId, cli: s(r.cli) ?? (sid ? chats.get(sid)?.kind ?? null : null) };
      const common = { startTs: iso(start), durationMs: Math.max(0, end - start) };
      if (r.kind === 'agent') push(end, { id: `work:${String(r.id)}`, kind: 'agent.work', ...base, ...common, endedBy: s(r.end_cause), basis: s(r.basis), ticket: s(r.ticket_key) });
      else if (r.kind === 'wait') push(end, { id: `wait:${String(r.id)}`, kind: 'wait', ...base, ...common, cause: s(r.cause), clearedBy: s(r.end_cause), ticket: s(r.ticket_key) });
      else if (r.cause === 'closed') push(end, { id: `closed:${String(r.id)}`, kind: 'idx.closed', projectId: null, chatId: null, cli: null, accountId: null, ...common });
    }
  }

  /** Approvals: the stored card (asked) and its resolution (answered), with who answered from the approvals log. Never what it asked. */
  private approvals(found: Row[], push: Push, ids: IdsOf): void {
    const rows = found as Array<{ id: string; session_id: string; tool: string; resolved_as: string | null; ts: number }>;
    if (rows.length === 0) return;
    const log = this.approvalLog();
    for (const r of rows) {
      const base = { ...ids(r.session_id), approvalId: r.id, tool: safeName(r.tool) };
      push(r.ts, { id: `approval.asked:${r.id}`, kind: 'approval.asked', ...base });
      if (r.resolved_as === null) continue;
      const entry = log.get(r.id);
      const by = entry ? (entry.via === 'phone' ? 'phone' : EVENT_FEED.answeredBy[entry.outcome] ?? null) : null;
      push(r.ts, { id: `approval.answered:${r.id}`, kind: 'approval.answered', ...base, answer: r.resolved_as, by, level: entry?.level ?? null });
    }
  }

  /** The approvals log as last parsed, with the size and time the file had then (IDX-1900: it is parsed again only when either changed). */
  private approvalsRead: { size: number; mtimeMs: number; log: ApprovalLog } | null = null;

  private approvalLog(): ApprovalLog {
    const f = this.d.approvalsFile;
    if (!f || !existsSync(f)) return new Map();
    const out: ApprovalLog = new Map();
    try {
      const { size, mtimeMs } = statSync(f); // before the read: a line added in between changes the next look
      if (this.approvalsRead && this.approvalsRead.size === size && this.approvalsRead.mtimeMs === mtimeMs) return this.approvalsRead.log;
      for (const line of readFileSync(f, 'utf8').split('\n')) {
        if (!line) continue;
        try {
          const e = JSON.parse(line) as { id?: unknown; outcome?: unknown; via?: unknown; level?: unknown };
          if (typeof e.id !== 'string' || typeof e.outcome !== 'string') continue;
          out.set(e.id, { outcome: e.outcome, ...(typeof e.via === 'string' ? { via: e.via } : {}), ...(typeof e.level === 'string' ? { level: e.level } : {}) });
        } catch { /* torn line */ }
      }
      this.approvalsRead = { size, mtimeMs, log: out };
    } catch { /* unreadable: who answered stays unknown */ }
    return out;
  }

  /** IDX-1900: calls read without their result yet, per chat: the result comes in a later message, so a read of only new messages can finish them. */
  private readonly waiting = new Map<string, Map<string, ToolUse>>();

  /**
   * ticket 1905: the rows `tools` reads for a whole range, gathered a quarter of an hour of one chat at a time, so the caller can let the engine breathe in
   * between (all at once held it for about a second on a busy day). Hand the result to `read`.
   */
  *collectTools(from: number, to: number): Generator<void, CollectedTools> {
    const top = this.topRow();
    const active = (this.d.db.prepare('SELECT id FROM sessions WHERE last_event_at >= ? AND created_at < ?').all(from, to) as Array<{ id: string }>).map((x) => x.id);
    const q = this.d.db.prepare(TOOL_ROWS('m.session_id = ? AND m.ts >= ? AND m.ts < ?'));
    const rows = new Map<string, ToolRow[]>();
    for (const sid of active) {
      const list: ToolRow[] = [];
      for (let at = from; at < to; at += EVENT_FEED.collectSliceMs) { for (const x of q.all(sid, at, Math.min(to, at + EVENT_FEED.collectSliceMs)) as ToolRow[]) list.push(x); yield; }
      if (list.length > 0) rows.set(sid, list);
    }
    return { from, top, rows };
  }

  /**
   * Tool calls of the chats active in the range: one line per call that has its result (a call still running or never answered has none).
   * Only the part type, id, name and error flag are selected, plus the command (classified here, never written) and a file path for
   * file tools (written only project-relative). Rows copied into a fork before it was made are skipped (they belong to the first chat).
   */
  private tools(from: number, to: number, push: Push, ids: IdsOf, chats: Map<string, ChatRow>, afterRow: number | null, collected?: CollectedTools): void {
    const active = new Set((this.d.db.prepare('SELECT id FROM sessions WHERE last_event_at >= ? AND created_at < ?').all(from, to) as Array<{ id: string }>).map((r) => r.id));
    if (afterRow === null) this.waiting.clear();
    if (active.size === 0) return;
    const bySession = new Map<string, ToolRow[]>();
    if (collected) {
      for (const [sid, rows] of collected.rows) if (active.has(sid)) bySession.set(sid, rows);
    } else if (afterRow === null) {
      const q = this.d.db.prepare(TOOL_ROWS('m.session_id = ? AND m.ts >= ?'));
      for (const sid of active) bySession.set(sid, q.all(sid, from) as ToolRow[]);
    } else {
      for (const r of this.d.db.prepare(`${TOOL_ROWS('m.rowid > ? AND m.ts >= ?')} ORDER BY m.ts, m.rowid`).all(afterRow, from) as ToolRow[]) {
        if (!active.has(r.sid)) continue;
        const list = bySession.get(r.sid);
        if (list) list.push(r); else bySession.set(r.sid, [r]);
      }
    }
    for (const [sid, rows] of bySession) {
      const chat = chats.get(sid);
      const roots = [chat?.copy, chat?.path].filter((x): x is string => typeof x === 'string' && x !== '');
      const createdAt = chat?.created_at ?? 0;
      const uses = new Map([...(this.waiting.get(sid) ?? [])].filter(([, u]) => u.ts >= from));
      const results = new Map<string, { ts: number; err: unknown }>();
      for (const r of rows) {
        if (typeof r.pid !== 'string' || r.pid === '') continue;
        if (r.t === 'tool_use') { if (r.ts >= createdAt && !uses.has(r.pid)) uses.set(r.pid, { ts: r.ts, name: r.name, cmd: r.cmd, fp: r.fp }); }
        else if (!results.has(r.pid)) results.set(r.pid, { ts: r.ts, err: r.err });
      }
      const open = new Map([...uses].filter(([pid]) => !results.has(pid)));
      if (open.size > 0) this.waiting.set(sid, open); else this.waiting.delete(sid);
      for (const [pid, u] of uses) {
        const res = results.get(pid);
        if (!res) continue;
        const name = safeName(u.name);
        const tool = typeof u.name === 'string' ? u.name : '';
        const kind = EVENT_FEED.fileTools.includes(tool) ? 'file.change' : EVENT_FEED.shellTools.includes(tool) ? commandKind(u.cmd) ?? 'tool' : 'tool';
        push(u.ts, {
          id: `tool:${sid}:${pid}`, kind, ...ids(sid), toolUseId: pid, tool: name, ok: res.err === 1 || res.err === true ? false : res.err === 0 || res.err === false ? true : null,
          durationMs: res.ts >= u.ts ? res.ts - u.ts : null,
          ...(kind === 'file.change' ? { file: relativePath(u.fp, roots) } : {}),
        });
      }
    }
  }

  /** Background jobs and sub-agents that ended (an interrupted job that resumes and ends again is a second line). */
  private jobs(from: number, to: number, push: Push, ids: IdsOf): void {
    const rows = this.d.db.prepare('SELECT id, session_id, project_id, kind, task_type, start_ts, end_ts, outcome FROM job_history WHERE end_ts IS NOT NULL AND end_ts >= ? AND end_ts < ?').all(from, to) as Array<Record<string, unknown>>;
    for (const r of rows) {
      const sid = s(r.session_id);
      const end = Number(r.end_ts);
      const sub = typeof r.task_type === 'string' && EVENT_FEED.subagentTaskTypes.includes(r.task_type);
      push(end, {
        id: `job:${String(r.id)}:${end}`, kind: sub ? 'subagent' : 'job', ...ids(sid), projectId: s(r.project_id) ?? ids(sid).projectId,
        jobId: String(r.id), jobKind: s(r.kind), taskType: safeName(r.task_type), startTs: iso(Number(r.start_ts)), durationMs: Math.max(0, end - Number(r.start_ts)), outcome: s(r.outcome),
      });
    }
  }

  /** A chat that hit a usage limit and waits for the reset (one row per chat; the line it will send is never read). */
  private limits(from: number, to: number, push: Push, ids: IdsOf): void {
    const rows = this.d.db.prepare('SELECT session_id, project_id, profile_id, kind, reset_at, since FROM limit_resumes WHERE since >= ? AND since < ?').all(from, to) as Array<Record<string, unknown>>;
    for (const r of rows) {
      const sid = String(r.session_id);
      push(Number(r.since), { id: `limit.hit:${sid}:${Number(r.since)}`, kind: 'limit.hit', ...ids(sid), projectId: s(r.project_id), accountId: s(r.profile_id), cli: s(r.kind) ?? ids(sid).cli, resetAt: iso(Number(r.reset_at)) });
    }
  }

  /** Error records (main, host, windows, crashes): where and what kind, never the message or stack. */
  private errors(from: number, to: number, push: Push, ids: IdsOf): void {
    const f = this.d.errorsFile;
    if (!f || !existsSync(f)) return;
    let text: string;
    try { text = readFileSync(f, 'utf8'); } catch { return; }
    const C = EVENT_FEED.crash;
    for (const line of text.split('\n')) {
      if (!line) continue;
      let r: { id?: unknown; ts?: unknown; component?: unknown; kind?: unknown; context?: Record<string, unknown> };
      try { r = JSON.parse(line) as typeof r; } catch { continue; }
      if (typeof r.id !== 'string' || typeof r.ts !== 'number' || typeof r.component !== 'string') continue; // a "bump" line or a foreign one
      const component = r.component;
      const errorKind = typeof r.kind === 'string' ? r.kind : null;
      const crash = C.components.includes(component.split('.')[0]!) || (errorKind !== null && C.kinds.includes(errorKind));
      const sid = s(r.context?.sessionId);
      push(r.ts, { id: `error:${r.id}`, kind: crash ? 'crash' : 'error', ...ids(sid), projectId: s(r.context?.projectId) ?? ids(sid).projectId, errorId: r.id, component: safeName(component), errorKind: safeName(errorKind) });
    }
  }
}

/** Runs a sliced read to its end at once (the callers that answer a question now). */
function drain<T>(it: Generator<void, T>): T {
  for (let r = it.next(); ; r = it.next()) if (r.done) return r.value;
}

/** The tool parts of the messages `where` picks (`m` = messages): the columns `tools` explains. */
const TOOL_ROWS = (where: string): string => `SELECT m.session_id AS sid, m.ts AS ts, json_extract(j.value, '$.type') AS t, json_extract(j.value, '$.id') AS pid, json_extract(j.value, '$.name') AS name,
        json_extract(j.value, '$.isError') AS err, json_extract(j.value, '$.input.command') AS cmd,
        COALESCE(json_extract(j.value, '$.input.file_path'), json_extract(j.value, '$.input.notebook_path'), json_extract(j.value, '$.input.path')) AS fp
      FROM messages m, json_each(m.parts) j
      WHERE ${where} AND json_valid(m.parts) AND (m.parts LIKE '%"tool_use"%' OR m.parts LIKE '%"tool_result"%')
        AND json_extract(j.value, '$.type') IN ('tool_use', 'tool_result')`;
