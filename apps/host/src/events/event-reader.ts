import { existsSync, readFileSync } from 'node:fs';
import { EVENT_FEED } from '@idx/protocol/config-event-feed';
import { cleanEvent, commandKind, relativePath, safeName, type FeedEvent } from '@idx/protocol/event-feed';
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

  read(from: number, to: number, toolsFrom: number = from): TimedEvent[] {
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
    this.turns(from, to, push);
    this.spans(from, to, push, ids, chats);
    this.approvals(from, to, push, ids);
    this.tools(Math.max(from, toolsFrom), to, push, ids, chats);
    this.jobs(from, to, push, ids);
    this.limits(from, to, push, ids);
    this.errors(from, to, push, ids);
    out.sort((a, b) => a.ms - b.ms || (a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0));
    return out;
  }

  private chats(): Map<string, ChatRow> {
    const rows = this.d.db.prepare(`SELECT s.id, s.project_id, s.profile_id, s.kind, p.path, c.path AS copy, s.created_at
      FROM sessions s LEFT JOIN projects p ON p.id = s.project_id LEFT JOIN chat_copies c ON c.session_id = s.id`).all() as ChatRow[];
    return new Map(rows.map((r) => [r.id, r]));
  }

  /** Usage ledger: one line per reply, cost by the shared cost rule (each reply counted once). */
  private turns(from: number, to: number, push: Push): void {
    const rows = this.d.db.prepare(`SELECT id, ts, cli, model, account_id, in_total, cache_read, cache_write, out, reasoning, calls, cost_usd, cost_source,
      duration_ms, session_id, project_id, ticket_key FROM ${USAGE_EVENTS_FIXED} WHERE kind = 'turn' AND ts >= ? AND ts < ?`).all(from, to) as Array<Record<string, unknown>>;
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
  private spans(from: number, to: number, push: Push, ids: IdsOf, chats: Map<string, ChatRow>): void {
    const rows = this.d.db.prepare(`SELECT id, kind, start_ts, end_ts, project_id, session_id, cli, ticket_key, basis, cause, end_cause FROM time_spans
      WHERE end_ts IS NOT NULL AND end_ts >= ? AND end_ts < ? AND kind IN ('agent', 'wait', 'gap')`).all(from, to) as Array<Record<string, unknown>>;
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
  private approvals(from: number, to: number, push: Push, ids: IdsOf): void {
    const rows = this.d.db.prepare('SELECT id, session_id, tool, resolved_as, ts FROM permissions WHERE ts >= ? AND ts < ?').all(from, to) as Array<{ id: string; session_id: string; tool: string; resolved_as: string | null; ts: number }>;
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

  private approvalLog(): Map<string, { outcome: string; via?: string; level?: string }> {
    const out = new Map<string, { outcome: string; via?: string; level?: string }>();
    const f = this.d.approvalsFile;
    if (!f || !existsSync(f)) return out;
    try {
      for (const line of readFileSync(f, 'utf8').split('\n')) {
        if (!line) continue;
        try {
          const e = JSON.parse(line) as { id?: unknown; outcome?: unknown; via?: unknown; level?: unknown };
          if (typeof e.id !== 'string' || typeof e.outcome !== 'string') continue;
          out.set(e.id, { outcome: e.outcome, ...(typeof e.via === 'string' ? { via: e.via } : {}), ...(typeof e.level === 'string' ? { level: e.level } : {}) });
        } catch { /* torn line */ }
      }
    } catch { /* unreadable: who answered stays unknown */ }
    return out;
  }

  /**
   * Tool calls of the chats active in the range: one line per call that has its result (a call still running or never answered has none).
   * Only the part type, id, name and error flag are selected, plus the command (classified here, never written) and a file path for
   * file tools (written only project-relative). Rows copied into a fork before it was made are skipped (they belong to the first chat).
   */
  private tools(from: number, to: number, push: Push, ids: IdsOf, chats: Map<string, ChatRow>): void {
    const active = this.d.db.prepare('SELECT id FROM sessions WHERE last_event_at >= ? AND created_at < ?').all(from, to) as Array<{ id: string }>;
    if (active.length === 0) return;
    const q = this.d.db.prepare(`SELECT m.ts AS ts, json_extract(j.value, '$.type') AS t, json_extract(j.value, '$.id') AS pid, json_extract(j.value, '$.name') AS name,
        json_extract(j.value, '$.isError') AS err, json_extract(j.value, '$.input.command') AS cmd,
        COALESCE(json_extract(j.value, '$.input.file_path'), json_extract(j.value, '$.input.notebook_path'), json_extract(j.value, '$.input.path')) AS fp
      FROM messages m, json_each(m.parts) j
      WHERE m.session_id = ? AND m.ts >= ? AND json_valid(m.parts) AND (m.parts LIKE '%"tool_use"%' OR m.parts LIKE '%"tool_result"%')
        AND json_extract(j.value, '$.type') IN ('tool_use', 'tool_result')`);
    for (const { id: sid } of active) {
      const chat = chats.get(sid);
      const roots = [chat?.copy, chat?.path].filter((x): x is string => typeof x === 'string' && x !== '');
      const createdAt = chat?.created_at ?? 0;
      const uses = new Map<string, { ts: number; name: unknown; cmd: unknown; fp: unknown }>();
      const results = new Map<string, { ts: number; err: unknown }>();
      for (const r of q.all(sid, from) as Array<{ ts: number; t: string; pid: unknown; name: unknown; err: unknown; cmd: unknown; fp: unknown }>) {
        if (typeof r.pid !== 'string' || r.pid === '') continue;
        if (r.t === 'tool_use') { if (r.ts >= createdAt && !uses.has(r.pid)) uses.set(r.pid, { ts: r.ts, name: r.name, cmd: r.cmd, fp: r.fp }); }
        else if (!results.has(r.pid)) results.set(r.pid, { ts: r.ts, err: r.err });
      }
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
