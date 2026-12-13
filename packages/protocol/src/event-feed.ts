/**
 * IDX-1716 event feed: the line shape, the allow-list that every line passes before it is written, the shell command classes and the
 * day summary. Pure (no I/O): the host's reader builds lines from its stored records, the writer appends them, and `idx_day_summary`
 * runs `summarizeDay` over the lines of the file, so the file and the tools give the same numbers.
 */
import { EVENT_FEED, type EventKind } from './config-event-feed.js';

export type Json = string | number | boolean | null;

/** One line of the feed. The common fields are on every line (null = not known); the rest depend on `kind` (see FIELDS). */
export interface FeedEvent {
  v: number;
  id: string;
  kind: EventKind;
  /** ISO time (UTC). The file a line is in is the LOCAL day of this time. */
  ts: string;
  projectId: string | null;
  chatId: string | null;
  cli: string | null;
  accountId: string | null;
  [field: string]: Json;
}

const COMMON = ['v', 'id', 'kind', 'ts', 'projectId', 'chatId', 'cli', 'accountId'] as const;
const TOOL = ['toolUseId', 'tool', 'ok', 'durationMs'] as const;
const JOB = ['jobId', 'jobKind', 'taskType', 'startTs', 'durationMs', 'outcome'] as const;

/** The only fields a line of each kind may carry besides the common ones. Anything else is dropped before writing. */
export const FIELDS: Readonly<Record<EventKind, readonly string[]>> = {
  turn: ['model', 'ticket', 'tokensIn', 'tokensOut', 'cacheRead', 'cacheWrite', 'reasoning', 'calls', 'costUsd', 'costSource', 'durationMs'],
  'agent.work': ['startTs', 'durationMs', 'endedBy', 'basis', 'ticket'],
  wait: ['cause', 'startTs', 'durationMs', 'clearedBy', 'ticket'],
  'approval.asked': ['approvalId', 'tool'],
  'approval.answered': ['approvalId', 'tool', 'answer', 'by', 'level'],
  tool: TOOL, test: TOOL, build: TOOL, 'git.commit': TOOL, 'git.push': TOOL, 'pr.open': TOOL,
  'file.change': [...TOOL, 'file'],
  subagent: JOB, job: JOB,
  'limit.hit': ['resetAt'],
  error: ['errorId', 'component', 'errorKind'],
  crash: ['errorId', 'component', 'errorKind'],
  'idx.closed': ['startTs', 'durationMs'],
};

const isKind = (k: unknown): k is EventKind => typeof k === 'string' && (EVENT_FEED.kinds as readonly string[]).includes(k);

/**
 * The last gate before a line is written: only the allowed fields of its kind, only plain values, strings cut to `maxFieldChars`,
 * numbers finite. Returns undefined for a line that is not a feed line (unknown kind, no id or time).
 */
export function cleanEvent(raw: Record<string, unknown>): FeedEvent | undefined {
  if (!isKind(raw.kind) || typeof raw.id !== 'string' || raw.id === '' || typeof raw.ts !== 'string') return undefined;
  const out: Record<string, Json> = {};
  for (const k of [...COMMON, ...FIELDS[raw.kind]]) {
    const v = raw[k];
    if (v === undefined || v === null) { out[k] = null; continue; }
    if (typeof v === 'string') out[k] = v.slice(0, EVENT_FEED.maxFieldChars);
    else if (typeof v === 'number') out[k] = Number.isFinite(v) ? v : null;
    else if (typeof v === 'boolean') out[k] = v;
    else out[k] = null;
  }
  out.v = EVENT_FEED.schema;
  return out as FeedEvent;
}

/** A tool or agent name as written: the name when it looks like one, else `other`. */
export const safeName = (name: unknown): string | null =>
  typeof name !== 'string' || name === '' ? null : EVENT_FEED.namePattern.test(name) ? name : 'other';

/** The class of a shell command (test, build, commit, push, pull request), or null. Only the class leaves this function. */
export function commandKind(command: unknown): 'test' | 'build' | 'git.commit' | 'git.push' | 'pr.open' | null {
  if (typeof command !== 'string') return null;
  const steps = command.slice(0, 2_000).split(/&&|\|\||;|\||\n/);
  for (let step of steps) {
    step = step.trim();
    // Skip what only sets the scene: `VAR=value`, `timeout N`, `time`, `env`.
    for (;;) {
      const next = step.replace(/^([A-Za-z_][A-Za-z0-9_]*=\S*|timeout\s+\S+|time|env|command|exec)\s+/, '');
      if (next === step) break;
      step = next;
    }
    if (step === '' || /^cd\b/.test(step)) continue;
    for (const c of EVENT_FEED.commands) if (c.re.test(step)) return c.kind;
  }
  return null;
}

/** A path as the feed may show it: relative to the chat's folder or project, only when it is inside one; otherwise null. */
export function relativePath(path: unknown, roots: readonly string[]): string | null {
  if (typeof path !== 'string' || path === '') return null;
  const parts = (p: string) => p.split('/');
  if (!path.startsWith('/') && !path.startsWith('~')) {
    return parts(path).some((s) => s === '..') ? null : path.replace(/^\.\//, '').slice(0, EVENT_FEED.maxFieldChars);
  }
  for (const root of roots) {
    const r = root.replace(/\/+$/, '');
    if (r !== '' && path.startsWith(`${r}/`)) {
      const rel = path.slice(r.length + 1);
      return rel === '' || parts(rel).some((s) => s === '..') ? null : rel.slice(0, EVENT_FEED.maxFieldChars);
    }
  }
  return null;
}

/** Parses the text of a feed file: one line each, a torn or foreign line skipped. */
export function parseFeed(text: string): FeedEvent[] {
  const out: FeedEvent[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const e = JSON.parse(line) as Record<string, unknown>;
      if (e && typeof e === 'object' && isKind(e.kind) && typeof e.id === 'string') out.push(e as FeedEvent);
    } catch { /* torn or foreign line */ }
  }
  return out;
}

export interface DayTotals {
  turns: number;
  toolCalls: number;
  toolFailed: number;
  tests: number;
  testsFailed: number;
  builds: number;
  buildsFailed: number;
  fileChanges: number;
  commits: number;
  pushes: number;
  pullRequests: number;
  approvalsAsked: number;
  approvalsAnswered: number;
  /** Answered by the person (on the Mac or the phone) vs by the app's own rules (away answer, timeout, Bypass). */
  approvalsByYou: number;
  approvalsByApp: number;
  waits: number;
  /** Time chats waited on the person (approvals, questions, errors), summed. */
  waitingOnYouMs: number;
  /** Time agents worked, summed over chats (two chats at once count twice). */
  agentWorkingMs: number;
  /** Null when no reply of the day reported it. */
  tokensIn: number | null;
  tokensOut: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  costUsd: number | null;
  /** Replies that reported no cost. */
  unpricedTurns: number;
  subagents: number;
  jobs: number;
  limitHits: number;
  errors: number;
  crashes: number;
  closedMs: number;
}

export interface DaySummary {
  v: number;
  day: string;
  events: number;
  totals: DayTotals;
  byProject: Array<{ projectId: string | null } & DayTotals>;
  byCli: Array<{ cli: string | null } & DayTotals>;
}

const zero = (): DayTotals => ({
  turns: 0, toolCalls: 0, toolFailed: 0, tests: 0, testsFailed: 0, builds: 0, buildsFailed: 0, fileChanges: 0, commits: 0, pushes: 0, pullRequests: 0,
  approvalsAsked: 0, approvalsAnswered: 0, approvalsByYou: 0, approvalsByApp: 0, waits: 0, waitingOnYouMs: 0, agentWorkingMs: 0,
  tokensIn: null, tokensOut: null, cacheRead: null, cacheWrite: null, costUsd: null, unpricedTurns: 0,
  subagents: 0, jobs: 0, limitHits: 0, errors: 0, crashes: 0, closedMs: 0,
});

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** Adds a reported number; a field nobody reported stays null (never 0). */
const addOpt = (cur: number | null, v: unknown): number | null => { const n = num(v); return n === null ? cur : (cur ?? 0) + n; };

function add(t: DayTotals, e: FeedEvent): void {
  const ms = num(e.durationMs) ?? 0;
  const failed = e.ok === false;
  switch (e.kind) {
    case 'turn':
      t.turns += 1;
      t.tokensIn = addOpt(t.tokensIn, e.tokensIn); t.tokensOut = addOpt(t.tokensOut, e.tokensOut);
      t.cacheRead = addOpt(t.cacheRead, e.cacheRead); t.cacheWrite = addOpt(t.cacheWrite, e.cacheWrite);
      if (num(e.costUsd) === null) t.unpricedTurns += 1;
      else t.costUsd = Math.round(((t.costUsd ?? 0) + num(e.costUsd)!) * 1e6) / 1e6;
      return;
    case 'agent.work': t.agentWorkingMs += ms; return;
    case 'wait': t.waits += 1; t.waitingOnYouMs += ms; return;
    case 'approval.asked': t.approvalsAsked += 1; return;
    case 'approval.answered':
      t.approvalsAnswered += 1;
      if (e.by === 'you' || e.by === 'phone') t.approvalsByYou += 1; else if (e.by === 'idx') t.approvalsByApp += 1;
      return;
    case 'subagent': t.subagents += 1; return;
    case 'job': t.jobs += 1; return;
    case 'limit.hit': t.limitHits += 1; return;
    case 'error': t.errors += 1; return;
    case 'crash': t.crashes += 1; return;
    case 'idx.closed': t.closedMs += ms; return;
    default: break;
  }
  // Tool kinds.
  t.toolCalls += 1;
  if (failed) t.toolFailed += 1;
  if (e.kind === 'test') { t.tests += 1; if (failed) t.testsFailed += 1; }
  else if (e.kind === 'build') { t.builds += 1; if (failed) t.buildsFailed += 1; }
  else if (e.kind === 'file.change') { if (!failed) t.fileChanges += 1; }
  else if (e.kind === 'git.commit') { if (!failed) t.commits += 1; }
  else if (e.kind === 'git.push') { if (!failed) t.pushes += 1; }
  else if (e.kind === 'pr.open') { if (!failed) t.pullRequests += 1; }
}

/** One day in numbers from that day's lines (the file's lines or the same lines from the tool). */
export function summarizeDay(day: string, events: readonly FeedEvent[]): DaySummary {
  const totals = zero();
  const byProject = new Map<string | null, DayTotals>();
  const byCli = new Map<string | null, DayTotals>();
  const seen = new Set<string>();
  let n = 0;
  for (const e of events) {
    if (seen.has(e.id)) continue; // a reader de-duplicates by id; so does the summary
    seen.add(e.id);
    n += 1;
    add(totals, e);
    const p = e.projectId ?? null;
    const c = e.cli ?? null;
    if (!byProject.has(p)) byProject.set(p, zero());
    if (!byCli.has(c)) byCli.set(c, zero());
    add(byProject.get(p)!, e);
    add(byCli.get(c)!, e);
  }
  const order = <K extends string | null>(a: K, b: K): number => (a === null ? 1 : b === null ? -1 : a.localeCompare(b));
  return {
    v: EVENT_FEED.schema, day, events: n, totals,
    byProject: [...byProject].sort(([a], [b]) => order(a, b)).map(([projectId, t]) => ({ projectId, ...t })),
    byCli: [...byCli].sort(([a], [b]) => order(a, b)).map(([cli, t]) => ({ cli, ...t })),
  };
}
