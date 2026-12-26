import { z } from 'zod';
import { RUN_WATCH, resolveRunLimit, runRuleOn, type RunRuleId } from './config-run-watch.js';

/*
 * IDX-1604: Run watch, pure part. The service gathers `RunFact`s from what the host already holds; these functions turn them into the
 * listed rows and the flags. Every clock is passed in. A figure that cannot be measured is null ("not observed", "not reported"), never 0.
 */

export const RunKind = z.enum(RUN_WATCH.kinds);
export type RunKind = z.infer<typeof RunKind>;

export const RunFlag = z.object({
  rule: z.enum(['long', 'silent', 'orphan', 'token', 'leftover']),
  /** The sentence behind the flag (what it saw, with the numbers). */
  text: z.string(),
  /** When this flag was first seen (ms); null = not tracked. */
  since: z.number().nullable(),
});
export type RunFlag = z.infer<typeof RunFlag>;

export const RunItem = z.object({
  /** Stable while the thing runs: `chat:<id>`, `task:<id>`, `worker:<id>`, `proc:<chat>:<pid>`. */
  id: z.string().min(1),
  kind: RunKind,
  /** Plain name, as the step rows name jobs. */
  name: z.string(),
  /** IDX-1912: preview = safe to stop and start again, app = a program of its own. Absent = not known. */
  role: z.enum(['preview', 'app', 'program']).optional(),
  /** The command and folder behind the name (redacted, cut), for the hover text. */
  command: z.string().optional(),
  folder: z.string().optional(),
  /** The chat this thing belongs to (a chat's own row: itself). null = a program with no known chat. */
  sessionId: z.string().nullable(),
  projectId: z.string().nullable(),
  project: z.string().nullable(),
  /** Who started it: the chat (for a Worker, its lead chat) and the lead's role. */
  startedBy: z.object({
    chatId: z.string().nullable(), chatName: z.string().nullable(),
    leadId: z.string().nullable(), leadName: z.string().nullable(), leadRole: z.enum(['ceo', 'team_lead']).nullable(),
  }),
  startedAt: z.number().nullable(),
  lastActivityAt: z.number().nullable(),
  /** False = the app cannot see whether it is active (a detached job with no output file it may read). */
  activityObserved: z.boolean(),
  tokens: z.number().nullable(),
  /** Whether the chat that started it still exists: alive = running or open, idle = exists, archived, gone, none = it has no parent. */
  parent: z.enum(['alive', 'idle', 'archived', 'gone', 'none']),
  /** proven = a process or pid that was checked; record = only a stored record says so. */
  alive: z.enum(['proven', 'record']),
  pid: z.number().nullable(),
  /** A chat row: a turn is running (the process alone is idle). */
  turn: z.boolean(),
  canStop: z.boolean(),
  canClear: z.boolean(),
  flags: z.array(RunFlag),
});
export type RunItem = z.infer<typeof RunItem>;

export const RunCounts = z.object({
  total: z.number().int().nonnegative(),
  flagged: z.number().int().nonnegative(),
  long: z.number().int().nonnegative(), silent: z.number().int().nonnegative(), orphan: z.number().int().nonnegative(),
  token: z.number().int().nonnegative(), leftover: z.number().int().nonnegative(),
  /** Detached jobs and agents that keep running after the app quits. */
  keepsRunning: z.number().int().nonnegative(),
});
export type RunCounts = z.infer<typeof RunCounts>;

export const RunList = z.object({
  /** False = the Labs switch is Off: nothing is flagged or listed (nothing is deleted). */
  enabled: z.boolean(),
  checkedAt: z.number().nullable(),
  items: z.array(RunItem),
  counts: RunCounts,
  /** More rows than `listMax`. */
  truncated: z.boolean(),
  /** The thresholds in force, so a line can say "over 6 h" without a second call. */
  limits: z.object({ longHours: z.number(), silentMinutes: z.number(), tokenThousands: z.number() }),
});
export type RunList = z.infer<typeof RunList>;

/** What the service knows about one thing before the rules look at it. A RunItem without flags, plus the clocks the rules need. */
export type RunFact = Omit<RunItem, 'flags'>;

export interface RunRulesInput {
  now: number;
  off: readonly string[];
  limits: Readonly<Record<string, number>>;
  /** Spans the Mac slept (from, to), oldest first: not counted as running or silent time. */
  asleep: ReadonlyArray<readonly [number, number]>;
  /** The clock went backwards since the last look: no time-based flag this round. */
  clockBack?: boolean;
  /** When each rule's flag was first seen for each thing (`<id>:<rule>`). Absent = not tracked. */
  firstSeen?: ReadonlyMap<string, number>;
}

const MIN = 60_000;
const HOUR = 60 * MIN;

/** The age as short words. */
export const runAge = (ms: number): string => (ms >= HOUR ? `${Math.floor(ms / HOUR)} h ${Math.floor((ms % HOUR) / MIN)} min` : `${Math.max(1, Math.floor(ms / MIN))} min`);

/** `from` to `to` minus the time the Mac slept inside it; never negative. A clock that went back gives 0. */
export function awakeMs(from: number, to: number, asleep: ReadonlyArray<readonly [number, number]>): number {
  if (to <= from) return 0;
  let span = to - from;
  for (const [a, b] of asleep) {
    const lo = Math.max(a, from);
    const hi = Math.min(b, to);
    if (hi > lo) span -= hi - lo;
  }
  return Math.max(0, span);
}

/** Add a sleep span: a gap between two looks that is longer than the wake gap (the span is the whole gap). Bounded, oldest dropped. */
export function noteSleep(spans: ReadonlyArray<readonly [number, number]>, prevTick: number | null, now: number): ReadonlyArray<readonly [number, number]> {
  if (prevTick === null || now <= prevTick || now - prevTick <= RUN_WATCH.wakeGapMs) return spans;
  return [...spans, [prevTick, now] as const].slice(-RUN_WATCH.sleepSpansMax);
}

const fmtTokens = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(n));

/** Why a thing has no owner, or null when it has one. A chat row and a thing whose parent is "none" never do. */
export function orphanWhy(f: Pick<RunFact, 'kind' | 'parent' | 'startedBy'>): string | null {
  if (f.kind === 'chat') return null;
  if (f.parent === 'gone') return f.kind === 'worker' && f.startedBy.leadId ? `its ${f.startedBy.leadRole === 'ceo' ? 'CEO' : f.startedBy.leadRole === 'team_lead' ? 'Team Lead' : 'lead'} chat no longer exists` : RUN_WATCH.copy.parentGone;
  if (f.parent === 'archived') return RUN_WATCH.copy.parentArchived;
  return null;
}

/** The flags for one thing. Pure. */
export function flagsFor(f: RunFact, r: RunRulesInput): RunFlag[] {
  const out: RunFlag[] = [];
  const on = (id: RunRuleId): boolean => runRuleOn(id, r.off);
  const since = (id: RunRuleId): number | null => r.firstSeen?.get(`${f.id}:${id}`) ?? null;
  const add = (rule: RunRuleId, text: string): void => { out.push({ rule, text, since: since(rule) }); };

  if (f.alive === 'record') {
    if (on('leftover')) add('leftover', RUN_WATCH.copy.flag.leftover);
    // A record nothing proves is not a run: no long, silent or token flag for it.
  } else {
    if (on('long') && !r.clockBack) {
      const hours = resolveRunLimit('long', r.limits.long);
      // A chat counts only while its turn runs; its idle process is not a long run.
      const start = f.startedAt;
      if (start !== null && (f.kind !== 'chat' || f.turn)) {
        const ran = awakeMs(start, r.now, r.asleep);
        if (ran > hours * HOUR) add('long', RUN_WATCH.copy.flag.long(runAge(ran), hours));
      }
    }
    if (on('silent') && !r.clockBack && f.activityObserved && f.lastActivityAt !== null && (f.kind !== 'chat' || f.turn)) {
      const min = resolveRunLimit('silent', r.limits.silent);
      const quiet = awakeMs(f.lastActivityAt, r.now, r.asleep);
      if (quiet > min * MIN) add('silent', RUN_WATCH.copy.flag.silent(runAge(quiet)));
    }
    if (on('orphan')) {
      const why = orphanWhy(f);
      if (why) add('orphan', RUN_WATCH.copy.flag.orphan(why));
    }
    if (on('token') && (f.kind === 'helper' || f.kind === 'worker') && f.tokens !== null) {
      const cap = resolveRunLimit('token', r.limits.token) * 1_000;
      if (cap > 0 && f.tokens > cap) add('token', RUN_WATCH.copy.flag.token(fmtTokens(f.tokens), fmtTokens(cap)));
    }
  }
  out.sort((a, b) => RUN_WATCH.ids.indexOf(a.rule) - RUN_WATCH.ids.indexOf(b.rule));
  return out;
}

/** Facts to the answer: flags, counts, order (flagged first, then oldest first), cap. */
export function buildRunList(facts: readonly RunFact[], r: RunRulesInput, checkedAt: number): RunList {
  const items: RunItem[] = facts.map((f) => ({ ...f, flags: flagsFor(f, r) }));
  const has = (it: RunItem, rule: RunRuleId): boolean => it.flags.some((x) => x.rule === rule);
  const counts: RunCounts = {
    total: items.length, flagged: items.filter((i) => i.flags.length > 0).length,
    long: items.filter((i) => has(i, 'long')).length, silent: items.filter((i) => has(i, 'silent')).length, orphan: items.filter((i) => has(i, 'orphan')).length,
    token: items.filter((i) => has(i, 'token')).length, leftover: items.filter((i) => has(i, 'leftover')).length,
    keepsRunning: items.filter((i) => (i.kind === 'detached' || i.kind === 'agent') && i.alive === 'proven').length,
  };
  items.sort((a, b) => Number(b.flags.length > 0) - Number(a.flags.length > 0) || (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity) || a.id.localeCompare(b.id));
  return {
    enabled: true, checkedAt, items: items.slice(0, RUN_WATCH.listMax), counts, truncated: items.length > RUN_WATCH.listMax,
    limits: { longHours: resolveRunLimit('long', r.limits.long), silentMinutes: resolveRunLimit('silent', r.limits.silent), tokenThousands: resolveRunLimit('token', r.limits.token) },
  };
}

/** ticket 1792: what the host can tell, cheaply, about the known pids of the listed jobs. A figure it could not read is null (never 0); `ports` is empty when none is listening or it could not look. */
export const RunResource = z.object({
  id: z.string().min(1),
  pid: z.number().int(),
  cpuPct: z.number().nullable(),
  rssBytes: z.number().nullable(),
  ports: z.array(z.number().int()),
  /** IDX-1912: ports that answer beyond this Mac and its own private (Tailscale) network. Absent = could not look. */
  open: z.array(z.number().int()).optional(),
});
export type RunResource = z.infer<typeof RunResource>;
export const RunResources = z.object({ at: z.number(), rows: z.array(RunResource) });
export type RunResources = z.infer<typeof RunResources>;

/** The things the page "Running on this Mac" lists, in its order: longest-running first. */
export function runningOnMac(items: readonly RunItem[]): RunItem[] {
  const kinds: readonly string[] = RUN_WATCH.view.kinds;
  return items.filter((i) => kinds.includes(i.kind) && i.alive === 'proven').sort((a, b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity) || a.id.localeCompare(b.id));
}

/** IDX-1912: the small preview servers older than `minAgeMs`, newest last: what "Stop old previews" offers. Apps and unknown programs are never in it. */
export function oldPreviews(items: readonly RunItem[], now: number, minAgeMs: number = RUN_WATCH.view.oldPreviewMs): RunItem[] {
  return runningOnMac(items).filter((i) => i.role === 'preview' && i.canStop && i.startedAt !== null && now - i.startedAt > minAgeMs);
}

export const EMPTY_RUN_LIST: RunList = {
  enabled: false, checkedAt: null, items: [], truncated: false,
  counts: { total: 0, flagged: 0, long: 0, silent: 0, orphan: 0, token: 0, leftover: 0, keepsRunning: 0 },
  limits: { longHours: RUN_WATCH.rules.long.defaultValue, silentMinutes: RUN_WATCH.rules.silent.defaultValue, tokenThousands: RUN_WATCH.rules.token.defaultValue },
};

/** The Home line, or null when nothing is flagged. Only parts above zero, joined with " · ", then "Review". */
export function homeLine(c: RunCounts, l: RunList['limits']): string | null {
  const H = RUN_WATCH.copy.home;
  const parts = [
    c.long > 0 ? H.long(c.long, l.longHours) : null, c.orphan > 0 ? H.orphan(c.orphan) : null, c.token > 0 ? H.token(c.token) : null,
    c.silent > 0 ? H.silent(c.silent, l.silentMinutes) : null, c.leftover > 0 ? H.leftover(c.leftover) : null,
  ].filter((x): x is string => x !== null);
  return parts.length === 0 ? null : [...parts, H.review].join(' · ');
}

/** Detached jobs and agents that keep running after the app quits (their process is checked alive), one label each: the name and its project. */
export function keepsRunningLabels(items: ReadonlyArray<Pick<RunItem, 'kind' | 'name' | 'alive' | 'project'>>): string[] {
  return items.filter((i) => (i.kind === 'detached' || i.kind === 'agent') && i.alive === 'proven').map((i) => (i.project ? `${i.name} (${i.project})` : i.name));
}

/**
 * IDX-1644: what a restart or quit would cut right now, beyond the chats' own status: the live helpers (sub-agents) and background jobs
 * of the CLI, grouped by chat. Reads only the one running list (never a second tracker). Only a thing whose process was checked alive counts
 * (`proven`); a stored record alone does not. Detached jobs and agents are not here: they keep running (see `keepsRunningLabels`).
 */
export interface RestartCut { sessionId: string | null; chatName: string | null; helpers: number; jobs: number }
export function restartCuts(items: ReadonlyArray<Pick<RunItem, 'kind' | 'alive' | 'sessionId'> & { startedBy?: Pick<RunItem['startedBy'], 'chatName'> }>): RestartCut[] {
  const by = new Map<string, RestartCut>();
  for (const i of items) {
    if (i.alive !== 'proven' || (i.kind !== 'helper' && i.kind !== 'job')) continue;
    const key = i.sessionId ?? '';
    const cut = by.get(key) ?? { sessionId: i.sessionId, chatName: i.startedBy?.chatName ?? null, helpers: 0, jobs: 0 };
    if (i.kind === 'helper') cut.helpers += 1; else cut.jobs += 1;
    if (cut.chatName === null && i.startedBy?.chatName) cut.chatName = i.startedBy.chatName;
    by.set(key, cut);
  }
  return [...by.values()];
}

/**
 * ticket 1863: of the `tracked` background jobs the host counts (keep-awake), the ones a restart cuts. A detached job outlives the CLI and the app
 * (the same rule `restartCuts` uses), so it never holds an update back. Only the watcher's own detached rows (`task:`) are part of that count; a
 * program found by the process scan (`proc:`) never was. Everything else, proven or not (a quiet monitor), still counts.
 */
export function jobsARestartCuts(tracked: number, items: ReadonlyArray<{ id: string; kind: string }>): number {
  return Math.max(0, tracked - items.filter((i) => i.kind === 'detached' && i.id.startsWith('task:')).length);
}

/** Rows a Team Lead may see: its own project. The CEO (no project) sees all. */
export function inScope(items: readonly RunItem[], projectId: string | undefined): RunItem[] {
  return projectId === undefined ? [...items] : items.filter((i) => i.projectId === projectId);
}

/** The words for a thing's second line in lists: kind, who started it, project, age. */
export function runWho(i: Pick<RunItem, 'startedBy' | 'kind'>): string | null {
  const s = i.startedBy;
  if (i.kind === 'worker' && s.leadName) return RUN_WATCH.copy.leadBy(s.leadRole, s.leadName);
  return s.chatName;
}
