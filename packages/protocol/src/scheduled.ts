import { SCHEDULED_WORK } from './config.js';
import type { Message } from './schemas/entities.js';

/*
 * IDX-235: the jobs a Claude chat scheduled and that still wait for their next fire, read from the chat's own tool calls and results:
 * CronCreate { cron, prompt, recurring? } (the result names the job id), CronDelete { id }, ScheduleWakeup { delaySeconds, prompt, reason,
 * stop? } (a later call replaces the earlier wake-up; stop ends it). /loop schedules through these same tools. Jobs live inside the running
 * CLI, so the caller passes `since` (when this CLI process started): a job made before it died with that process.
 * Pure: the same messages and clock always give the same list. A tool result that is an error means the job was never made.
 */
export interface ScheduledJob {
  /** The tool call's id (stable key). */
  key: string;
  kind: 'cron' | 'wakeup';
  /** The CLI's job id for CronDelete; null for a wake-up or when the result did not name one. */
  jobId: string | null;
  prompt: string;
  recurring: boolean;
  cron: string | null;
  createdAt: number;
  /** Next fire (ms), or null when it cannot be worked out (never a guess). */
  nextAt: number | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

function field(spec: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of spec.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    const step = m[2] === undefined ? 1 : Number(m[2]);
    if (step < 1) return null;
    let lo = min; let hi = max;
    if (m[1] !== '*') {
      const [a, b] = m[1]!.split('-');
      lo = Number(a); hi = b === undefined ? (m[2] === undefined ? lo : max) : Number(b);
    }
    if (lo < min || hi > max || lo > hi) return null;
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

/** The first minute after `after` (local time) that a 5-field cron expression matches; null when malformed or none within the search window. */
export function nextCronFire(cron: string, after: number): number | null {
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return null;
  const min = field(f[0]!, 0, 59); const hour = field(f[1]!, 0, 23); const dom = field(f[2]!, 1, 31);
  const mon = field(f[3]!, 1, 12); const dowRaw = field(f[4]!, 0, 7);
  if (!min || !hour || !dom || !mon || !dowRaw) return null;
  const dow = new Set([...dowRaw].map((d) => d % 7));
  const domAny = f[2] === '*'; const dowAny = f[4] === '*';
  const t = new Date(after);
  t.setSeconds(0, 0);
  t.setMinutes(t.getMinutes() + 1);
  const limit = after + SCHEDULED_WORK.searchDays * 86_400_000;
  while (t.getTime() <= limit) {
    if (!mon.has(t.getMonth() + 1)) { t.setMonth(t.getMonth() + 1, 1); t.setHours(0, 0, 0, 0); continue; }
    const dayOk = domAny && dowAny ? true : domAny ? dow.has(t.getDay()) : dowAny ? dom.has(t.getDate()) : dom.has(t.getDate()) || dow.has(t.getDay());
    if (!dayOk) { t.setDate(t.getDate() + 1); t.setHours(0, 0, 0, 0); continue; }
    if (!hour.has(t.getHours())) { t.setHours(t.getHours() + 1, 0, 0, 0); continue; }
    if (!min.has(t.getMinutes())) { t.setMinutes(t.getMinutes() + 1, 0, 0); continue; }
    return t.getTime();
  }
  return null;
}

function jobIdOf(res: { output: string; data?: unknown }): string | null {
  const d = res.data;
  if (isObj(d)) {
    const id = d.id ?? d.jobId ?? d.job_id;
    if (typeof id === 'string' || typeof id === 'number') return String(id);
  }
  const m = /\b(?:job\s*)?id\b["']?\s*[:=]?\s*["']?([A-Za-z0-9_-]{2,})/i.exec(res.output) ?? /\bjob\s+([A-Za-z0-9_-]{2,})/i.exec(res.output);
  return m?.[1] ?? null;
}

/** Every job the chat's calls made and nobody cancelled or replaced, in the order made (no clock applied). `since`: earlier calls are ignored. */
function collectJobs(messages: readonly Message[], since: number, now: number): ScheduledJob[] {
  const T = SCHEDULED_WORK.tools;
  const results = new Map<string, { output: string; isError: boolean; data?: unknown }>();
  for (const m of messages) {
    if (m.parentToolUseId !== undefined) continue;
    for (const p of m.parts) if (p.type === 'tool_result') results.set(p.id, { output: p.output, isError: p.isError, ...(p.data === undefined ? {} : { data: p.data }) });
  }
  let jobs: ScheduledJob[] = [];
  for (const m of messages) {
    if (m.parentToolUseId !== undefined || m.ts < since) continue;
    for (const p of m.parts) {
      if (p.type !== 'tool_use') continue;
      const input = isObj(p.input) ? p.input : {};
      const res = results.get(p.id);
      if (res?.isError) continue;
      if (p.name === T.create) {
        const cron = str(input.cron) ?? null;
        const recurring = input.recurring !== false;
        const nextAt = cron ? nextCronFire(cron, recurring ? Math.max(m.ts, now) : m.ts) : null;
        jobs.push({ key: p.id, kind: 'cron', jobId: res ? jobIdOf(res) : null, prompt: str(input.prompt) ?? '', recurring, cron, createdAt: m.ts, nextAt });
      } else if (p.name === T.remove) {
        const id = str(input.id);
        if (id) jobs = jobs.filter((j) => j.jobId !== id);
      } else if (p.name === T.wakeup) {
        jobs = jobs.filter((j) => j.kind !== 'wakeup'); // a new call replaces the earlier wake-up; stop ends it
        if (input.stop === true) continue;
        const secs = typeof input.delaySeconds === 'number' && input.delaySeconds >= 0 ? input.delaySeconds : null;
        jobs.push({ key: p.id, kind: 'wakeup', jobId: null, prompt: str(input.prompt) ?? '', recurring: false, cron: null, createdAt: m.ts, nextAt: secs === null ? null : m.ts + secs * 1000 });
      }
    }
  }
  return jobs;
}

/** When the job's wait is over: a recurring job's expiry, or a one-shot's fire time (a time not known counts for the grace period only), plus the grace. */
function waitEnd(j: ScheduledJob): number {
  if (j.recurring) return j.createdAt + SCHEDULED_WORK.recurringExpiryMs + SCHEDULED_WORK.fireGraceMs;
  return (j.nextAt ?? j.createdAt) + SCHEDULED_WORK.fireGraceMs;
}

/** The jobs still waiting at `now`, soonest first. `since` = when the CLI process that runs them started (earlier jobs died with the old one). */
export function scheduledJobs(messages: readonly Message[], now: number, since = 0): ScheduledJob[] {
  // A job is waiting until its fire has passed (plus a grace: it fires only when the CLI is idle); a recurring one until it expires.
  return collectJobs(messages, since, now).filter((j) => now < waitEnd(j)).sort((a, b) => (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity));
}

/**
 * ticket 1480: a watch that stopped without the agent saying it was done. `cli_gone`: the job is still due but the CLI that held it is not running
 * (stopped, crashed, quit, restarted: jobs live only inside the process). `expired`: a repeating job ran out its 7 days. `not_fired`: a one-shot's
 * time passed and the chat saw nothing since (the wake never arrived or failed). Pure; `runningSince` = when the running CLI started, null = none.
 * Only things that ended within `watch.lookbackMs` count, so an old chat never lights up.
 */
export type WatchEndReason = 'cli_gone' | 'expired' | 'not_fired';
export interface EndedWatch { job: ScheduledJob; reason: WatchEndReason }
export function endedWatches(messages: readonly Message[], now: number, opts: { runningSince: number | null; lastActivityAt: number }): EndedWatch[] {
  const W = SCHEDULED_WORK.watch;
  const out: EndedWatch[] = [];
  for (const j of collectJobs(messages, 0, now)) {
    const end = waitEnd(j);
    const heldByRunning = opts.runningSince !== null && j.createdAt >= opts.runningSince;
    if (now < end) {
      if (!heldByRunning && opts.lastActivityAt >= now - W.lookbackMs) out.push({ job: j, reason: 'cli_gone' });
      continue;
    }
    if (!heldByRunning || now - end > W.lookbackMs) continue;
    if (j.recurring) out.push({ job: j, reason: 'expired' });
    else if (opts.lastActivityAt < (j.nextAt ?? j.createdAt)) out.push({ job: j, reason: 'not_fired' });
  }
  return out.sort((a, b) => a.job.createdAt - b.job.createdAt);
}
