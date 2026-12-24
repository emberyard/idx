import { AGENT_RUNS, CHAT_OPTIONS, STEP_ROWS } from '#config';
import { SUPERVISOR } from '@idx/protocol/config-supervisor';
import type { OrchRow, Profile, Session } from '../host/rpc';
import { agentFailedCount } from '../details/agentFacts';
import type { AgentRun } from './runs';

/**
 * ticket 1574: the roster. One list of everything that works for a chat: the agents its replies started (`AgentRun`) and the workers it leads
 * (`OrchRow`). One count over that list (`rosterCounts`); the panel, its tab, the chat header button and the line under the chat all read it,
 * so they cannot say different numbers. Pure: no store, no clock (the caller passes `now`).
 */

export type EntryState = 'working' | 'needs' | 'queued' | 'stopped' | 'failed' | 'done';
export type EntryFlag = 'stuck' | 'failing';

export interface RosterEntry {
  key: string;
  kind: 'run' | 'worker';
  state: EntryState;
  /** Stuck or Failing: a mark on a working agent, from the Supervisor's own thresholds. */
  flag: EntryFlag | null;
  failedSteps: number;
  title: string;
  /** What the CliMark needs: the agent that runs it. */
  cli: Session['kind'];
  profileId: string;
  /** The model as the CLI reported it (or, for a sub-agent, the alias its call named). Null = not reported. */
  model: string | null;
  effort: string | null;
  /** The account's label, null when it is not known. */
  account: string | null;
  word: string;
  /** What it does now, or why it stopped. */
  line: string | null;
  steps: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  /** Total only (a sub-agent's CLI reports no split). */
  tokensTotal: number | null;
  /** Estimated cost from the host's per-reply record; absent = not known. */
  estUsd?: number;
  startedAt: number | null;
  ranMs: number | null;
  lastActivityAt: number | null;
  ticket: string | null;
  pr: { number: number; url: string | null } | null;
  /** The sub-agent run behind this row (opens its tab), or the worker row (its actions). */
  run?: AgentRun;
  worker?: OrchRow;
}

export interface RosterCounts {
  total: number; running: number; working: number; needs: number; queued: number; stuck: number; failing: number; finished: number;
  /** ticket 1599: helpers working = every helper that runs, waits on you or is queued (the same set as `running`). */
  helpers: number;
  /** Helpers that ended by failing. */
  failed?: number;
  /** ticket 1599: background jobs (shells, monitors, programs the chat started). A helper's own jobs are jobs, never added to `helpers`. */
  jobs: number;
}

export const isActive = (s: EntryState): boolean => s === 'working' || s === 'needs' || s === 'queued';

/**
 * THE count. Running = working + waiting on you + queued. Stuck and Failing are marks on working ones: they leave "working" and stay in "running".
 * ticket 1599: `helpers` is that running set; `jobs` is the chat's background jobs (from `jobsOf`), counted apart so a helper's own jobs are never
 * added to the helper count. The status line, the panel header and the sidebar badge all read this one function.
 */
export function rosterCounts(entries: readonly Pick<RosterEntry, 'state' | 'flag'>[], jobs = 0, extraHelpers = 0): RosterCounts {
  const c: RosterCounts = { total: entries.length + extraHelpers, running: extraHelpers, working: extraHelpers, needs: 0, queued: 0, stuck: 0, failing: 0, finished: 0, helpers: extraHelpers, jobs };
  for (const e of entries) {
    if (!isActive(e.state)) { c.finished += 1; if (e.state === 'failed') c.failed = (c.failed ?? 0) + 1; continue; }
    c.running += 1;
    c.helpers += 1;
    if (e.state === 'needs') c.needs += 1;
    else if (e.state === 'queued') c.queued += 1;
    else if (e.flag === 'stuck') c.stuck += 1;
    else if (e.flag === 'failing') c.failing += 1;
    else c.working += 1;
  }
  return c;
}

/** ticket 1599: background jobs for the count: shells, monitors and workflows, and programs the chat started that are not helper agents. Helpers are in the roster. */
export function jobsOf(bg: { jobs: readonly { taskType: string }[]; ownRunning: readonly { kind: string }[] }): number {
  return bg.jobs.filter((t) => t.taskType !== 'local_agent').length + bg.ownRunning.filter((p) => p.kind !== 'agent').length;
}

/**
 * ticket 1605: every helper that is DRAWN is counted, by kind. A helper the roster does not list (a program the chat started, a task whose call is not
 * in the loaded thread) still draws its own row in Work, so it counts as a helper here; the jobs under every helper and the chat's own jobs are the
 * jobs. `groups` and `other` are `workModel`'s; `entries` the roster's.
 */
export function drawnCounts(entries: readonly RosterEntry[], model: { groups: readonly { worker: { id: string }; jobs: readonly unknown[] }[]; other: readonly unknown[] }): { extraHelpers: number; jobs: number } {
  const listed = new Set(entries.map((e) => e.run?.item.task?.taskId).filter((x): x is string => x !== undefined));
  const extraHelpers = model.groups.filter((g) => !listed.has(g.worker.id)).length;
  const jobs = model.groups.reduce((n, g) => n + g.jobs.length, 0) + model.other.length;
  return { extraHelpers, jobs };
}

/** What the sidebar badge says for a chat: helpers and jobs, together. */
export const behindTotal = (c: Pick<RosterCounts, 'helpers' | 'jobs'>): number => c.helpers + c.jobs;

/** The status line has something to say: a helper works or waits, or a background job runs. */
export const hasRosterWork = (c: Pick<RosterCounts, 'helpers' | 'jobs' | 'needs'>): boolean => c.helpers + c.jobs + c.needs > 0;

/** The one line above the message box and at the foot of the panel: "3 helpers working \u00b7 1 needs you \u00b7 6 background jobs". A zero part is left out. */
export const rosterLine = (c: RosterCounts): string => {
  const parts: string[] = [];
  if (c.helpers > 0) parts.push(STEP_ROWS.status.helpers(c.helpers));
  if (c.needs > 0) parts.push(STEP_ROWS.status.needs(c.needs));
  if (c.jobs > 0) parts.push(STEP_ROWS.status.jobs(c.jobs));
  const failed = c.failed ? STEP_ROWS.status.failed(c.failed) : null;
  if (parts.length > 0) return [...parts, ...(failed ? [failed] : [])].join(' \u00b7 ');
  return [AGENT_RUNS.panel.line(c), ...(failed ? [failed] : [])].join(' \u00b7 '); // nothing runs: "No agents running" (and how many finished)
};

/**
 * ticket 1643: the line above the box once the reply has ended but helpers or background jobs of the chat still run. It names the first helper by
 * its current step ("Helper: Reading the logs · 2 background jobs still running"). Null when nothing runs behind the chat.
 */
export function idleBehindLine(entries: readonly Pick<RosterEntry, 'state' | 'line' | 'title'>[], c: Pick<RosterCounts, 'helpers' | 'jobs'>, extraHelper: string | null = null): string | null {
  const S = STEP_ROWS.status;
  const parts: string[] = [];
  if (c.helpers > 0) {
    const first = entries.find((e) => e.state === 'working' || e.state === 'queued');
    const step = (first ? (first.line ?? first.title) : extraHelper ?? '').trim();
    parts.push(step ? `${S.behindHelper(step)}${c.helpers > 1 ? ` ${S.behindHelperMore(c.helpers - 1)}` : ''}` : S.behindHelpers(c.helpers));
  }
  if (c.jobs > 0) parts.push(S.behindJobs(c.jobs));
  return parts.length > 0 ? parts.join(' · ') : null;
}

const MIN = 60_000;
const stuckMs = (): number => SUPERVISOR.rules.stuck.defaultValue * MIN;
const failingAt = (): number => SUPERVISOR.rules.failing.defaultValue;

/** Stuck or Failing, from the Supervisor's thresholds. Failing wins when both hold (it is the one with something to fix). */
export function flagOf(active: boolean, failedSteps: number, lastActivityAt: number | null, now: number, stuckAlready = false): EntryFlag | null {
  if (!active) return null;
  if (failedSteps >= failingAt()) return 'failing';
  if (stuckAlready || (lastActivityAt !== null && now - lastActivityAt >= stuckMs())) return 'stuck';
  return null;
}

/** A ticket key and a pull request named in some text. Nothing is looked up: only what the text says. */
export function workKeys(text: string): { ticket: string | null; pr: RosterEntry['pr'] } {
  let ticket: string | null = null;
  for (const m of text.matchAll(/\b([A-Z][A-Z0-9]{1,9})-(\d{1,6})\b/g)) {
    if (!AGENT_RUNS.panel.notTickets.includes(m[1]!)) { ticket = m[0]; break; }
  }
  const url = /https?:\/\/github\.com\/[^\s/)]+\/[^\s/)]+\/pull\/(\d+)/i.exec(text);
  if (url) return { ticket, pr: { number: Number(url[1]), url: url[0] } };
  const plain = /\b(?:PR|pull request)\s*#(\d{1,6})\b/i.exec(text);
  return { ticket, pr: plain ? { number: Number(plain[1]), url: null } : null };
}

const effortWord = (e: string | null | undefined): string | null => (e ? CHAT_OPTIONS.effortLevels.find((x) => x.id === e)?.label ?? null : null);

interface Context {
  session: Pick<Session, 'kind' | 'profileId' | 'chatOptions'> | undefined;
  profiles: readonly Profile[];
  now: number;
}

const accountOf = (profiles: readonly Profile[], id: string | null | undefined): string | null => (id ? profiles.find((p) => p.id === id)?.label ?? null : null);

const modelAlias = (input: unknown): string | null => {
  const m = input && typeof input === 'object' ? (input as Record<string, unknown>).model : undefined;
  return typeof m === 'string' && m.trim() ? m.trim() : null;
};

/** The newest sign of life of a sub-agent: its steps' times. Null when none was reported (never read from the start time: a run whose steps are not loaded is not "stuck"). */
function runActivity(run: AgentRun): number | null {
  let at = 0;
  for (const e of run.item.steps) if (e.kind === 'tool') at = Math.max(at, e.call.endedAt ?? 0, e.call.startedAt ?? 0);
  return at > 0 ? at : null;
}

export function entryOfRun(run: AgentRun, ctx: Context): RosterEntry {
  const state: EntryState = run.state === 'needs' ? 'needs' : run.state === 'working' ? 'working' : run.state === 'done' || run.state === 'paused' ? 'done' : run.word === AGENT_RUNS.states.failed ? 'failed' : 'stopped';
  const failedSteps = run.state === 'working' ? agentFailedCount(run.item) : 0;
  const lastActivityAt = state === 'working' ? runActivity(run) : null;
  const flag = flagOf(state === 'working', failedSteps, lastActivityAt, ctx.now);
  const { type, description, prompt } = { type: run.item.task?.subagentType ?? '', description: run.item.task?.description ?? '', prompt: typeof (run.item.call.input as { prompt?: unknown } | null)?.prompt === 'string' ? String((run.item.call.input as { prompt: string }).prompt) : '' };
  const keys = workKeys(`${run.title}\n${description}\n${type}\n${prompt}\n${run.line ?? ''}`);
  const total = run.tokens;
  return {
    key: run.id, kind: 'run', state, flag, failedSteps, title: run.title,
    cli: ctx.session?.kind ?? 'claude', profileId: ctx.session?.profileId ?? '',
    model: modelAlias(run.item.call.input), effort: null, account: accountOf(ctx.profiles, ctx.session?.profileId),
    word: run.state === 'paused' ? run.word : AGENT_RUNS.panel.stateWord[state], line: run.line,
    steps: run.steps, tokensIn: null, tokensOut: null, tokensTotal: total,
    startedAt: run.item.task?.startedAt ?? null, ranMs: run.ms, lastActivityAt,
    ticket: keys.ticket, pr: keys.pr, run,
  };
}

const WORKER_STATE: Record<OrchRow['state'], EntryState> = { queued: 'queued', working: 'working', stuck: 'working', needs_you: 'needs', done: 'done', failed: 'failed', stopped: 'stopped' };

export function entryOfWorker(row: OrchRow, ctx: Context): RosterEntry {
  const state = WORKER_STATE[row.state];
  const failedSteps = row.failedRun ?? 0;
  const lastActivityAt = row.lastActivityAt ?? null;
  const flag = flagOf(state === 'working', failedSteps, lastActivityAt, ctx.now, row.state === 'stuck');
  const keys = workKeys(`${row.task}\n${row.result?.text ?? ''}\n${row.result?.branch ?? ''}\n${row.lastLine}`);
  const startedAt = row.startedAt;
  const ranMs = startedAt === null ? null : Math.max(0, (row.finishedAt ?? ctx.now) - startedAt);
  const line = row.state === 'stuck' ? AGENT_RUNS.panel.stuckLine(Math.max(1, Math.round((ctx.now - (lastActivityAt ?? ctx.now)) / MIN))) : row.doing || row.lastLine || null;
  return {
    key: row.childId, kind: 'worker', state, flag, failedSteps, title: row.task,
    cli: row.cli, profileId: row.profileId, model: row.model, effort: effortWord(row.effort), account: accountOf(ctx.profiles, row.profileId),
    word: AGENT_RUNS.panel.stateWord[state], line,
    steps: row.steps ?? null, tokensIn: row.tokensIn ?? null, tokensOut: row.tokensOut ?? null, tokensTotal: row.tokensIn === undefined && row.tokensOut === undefined ? row.tokens ?? null : null,
    startedAt, ranMs, lastActivityAt, ticket: keys.ticket, pr: keys.pr, worker: row,
  };
}

/**
 * ticket 1605: a helper that an app restart cut and that was then resumed is the same helper: ONE row, the running one. The older row of the same
 * name and agent type that ended before the running one began is dropped. Two helpers that both run, or both ended, are never merged.
 */
export function oneRowPerHelper(entries: RosterEntry[]): RosterEntry[] {
  const identity = (e: RosterEntry): string => `${e.title}\u0000${e.run?.item.task?.subagentType ?? ''}`;
  const running = new Map<string, RosterEntry[]>();
  for (const e of entries) if (e.kind === 'run' && isActive(e.state)) running.set(identity(e), [...(running.get(identity(e)) ?? []), e]);
  return entries.filter((e) => {
    if (e.kind !== 'run' || isActive(e.state)) return true;
    const again = running.get(identity(e));
    if (!again) return true;
    const ended = e.run?.item.task?.endedAt;
    return !again.some((r) => ended === undefined || r.startedAt === null || ended <= r.startedAt);
  });
}

const rank = (e: RosterEntry): number => (e.state === 'needs' ? 0 : isActive(e.state) ? 1 : 2);

/** Needs you first, then the rest of the running ones, then the finished; inside each, the order they came in (a reply's agents, then the workers newest first). */
export function rosterOf(runs: readonly AgentRun[], rows: readonly OrchRow[], ctx: Context): RosterEntry[] {
  const workers = [...rows].sort((a, b) => b.createdAt - a.createdAt);
  const all = [...oneRowPerHelper(runs.map((r) => entryOfRun(r, ctx))), ...workers.map((w) => entryOfWorker(w, ctx))];
  return all.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).map((x) => x.e);
}

/** "Claude Opus 4" for a model (the caller's label function turns an id into a name); null when none was reported. */
export interface ModelTokens { label: string; tokensIn: number; tokensOut: number; unsplit: number }

/** Tokens by model over every entry: the figures the CLIs reported, grouped by the model they name. Unknown model = its own group. */
export function tokensByModel(entries: readonly RosterEntry[], label: (e: RosterEntry) => string): ModelTokens[] {
  const groups = new Map<string, ModelTokens>();
  for (const e of entries) {
    if (e.tokensIn === null && e.tokensOut === null && e.tokensTotal === null) continue;
    const name = label(e);
    const g = groups.get(name) ?? { label: name, tokensIn: 0, tokensOut: 0, unsplit: 0 };
    g.tokensIn += e.tokensIn ?? 0;
    g.tokensOut += e.tokensOut ?? 0;
    g.unsplit += e.tokensTotal ?? 0;
    groups.set(name, g);
  }
  return [...groups.values()];
}

