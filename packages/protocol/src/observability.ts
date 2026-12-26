/**
 * IDX-67 observability, the pure half (browser-safe: no node built-ins). Redaction, the error-record shape and the
 * metric key rules shared by main, host and renderer. The file writers live in `./log-file` (node only).
 *
 * Privacy rule: these records hold *where* and *what kind* of failure, never content. No prompt or answer text, no
 * tool input, no file contents, no secrets. A record's `context` keeps ids only (allow-listed keys).
 */
import { z } from 'zod';
import { DAY_MS, OBSERVABILITY, USAGE_PAGE } from './config.js';
import { hideSecrets } from './secret-mask.js';

export const LogLevel = z.enum(['debug', 'info', 'warn', 'error']);
export type LogLevel = z.infer<typeof LogLevel>;

/** Context keys a record may carry: ids and kinds only. Anything else is dropped. */
export const CONTEXT_KEYS = ['sessionId', 'projectId', 'windowId', 'terminalId', 'kind', 'method', 'code', 'pid', 'signal', 'exitCode', 'restarts', 'reason', 'url', 'repeats'] as const;
export type ContextKey = (typeof CONTEXT_KEYS)[number];

export const ErrorRecord = z.object({
  id: z.string(),
  /** Epoch ms of the first occurrence; `lastTs` of the latest when `count` > 1. */
  ts: z.number(),
  lastTs: z.number().optional(),
  count: z.number().int().positive().default(1),
  /** App version (main) or host version (host). */
  version: z.string(),
  /** main | host | renderer | gpu | crash (crash = a process gone / minidump). Sub-areas after a dot: `renderer.Chat`. */
  component: z.string().max(80),
  /** uncaught | unhandledRejection | boundary | onerror | exit | gone | rpc | session */
  kind: z.string().max(40),
  message: z.string(),
  stack: z.string().optional(),
  context: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
});
export type ErrorRecord = z.output<typeof ErrorRecord>;
export type ErrorRecordInput = Omit<z.input<typeof ErrorRecord>, 'id' | 'ts' | 'version' | 'count'> & { ts?: number | undefined };

// ---- Redaction ----

/**
 * Secret-looking values: provider keys, bearer/basic/token auth, API-key headers, JWTs, PEM blocks, webhook URLs,
 * token/key/secret/password assignments (env, JSON, YAML-ish), URL credentials. Every replacement keeps the
 * surrounding quotes and punctuation, so a redacted JSON line is still valid JSON.
 */
const V = `[^\\s,;}'"&]`; // one character of an unquoted value
const SECRET_WORDS = 'TOKEN|SECRET|PASSWORD|PASSWD|PWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIALS?|AUTH|COOKIE|SESSION_?KEY|CLIENT_?SECRET';
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted-private-key]'],
  [/\bsk-ant-[A-Za-z0-9_-]{8,}/g, '[redacted-key]'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '[redacted-key]'],
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/g, '[redacted-key]'],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, '[redacted-key]'],
  [/\bya29\.[0-9A-Za-z_-]{10,}/g, '[redacted-key]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{16,}/g, '[redacted-key]'],
  [/\bglpat-[A-Za-z0-9_-]{10,}/g, '[redacted-key]'],
  [/\bnpm_[A-Za-z0-9]{20,}/g, '[redacted-key]'],
  [/\bhf_[A-Za-z0-9]{20,}/g, '[redacted-key]'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, '[redacted-key]'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[redacted-key]'],
  [/https:\/\/hooks\.slack\.com\/[^\s"']+/g, 'https://hooks.slack.com/[redacted]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, '[redacted-jwt]'],
  [/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]'],
  [/\b((?:x-api-key|api-key|x-auth-token|cookie|set-cookie)\s*:\s*)[^\n"']+/gi, '$1[redacted]'],
  [/([?&#](?:token|key|access_token|refresh_token|id_token|api_key|apikey|auth|code|sig|signature|password|secret|client_secret)=)[^&\s"']+/gi, '$1[redacted]'],
  // NAME=value (env dumps, CLI flags) for any name containing a secret word.
  [new RegExp(`(\\b[A-Za-z0-9_]*(?:${SECRET_WORDS})[A-Za-z0-9_]*=)("[^"]*"|'[^']*'|${V}+)`, 'gi'), '$1[redacted]'],
  // NAME: value only when the value looks like a token (has a digit, 8+ chars): "SECRETS: secrets use…" stays readable.
  [new RegExp(`(\\b[A-Za-z0-9_]*(?:${SECRET_WORDS})[A-Za-z0-9_]*:\\s*)(?=${V}*\\d)${V}{8,}`, 'gi'), '$1[redacted]'],
  // "key": "value" / 'key': 'value' for secret-named keys (JSON and JS-ish).
  [/(["'])([A-Za-z0-9_-]*(?:token|secret|password|passwd|pwd|api_?key|apikey|authorization|credential|cookie|private_?key)[A-Za-z0-9_-]*)\1(\s*:\s*)(["'])(?:(?!\4)[^\\]|\\.)*\4/gi, '$1$2$1$3$4[redacted]$4'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@"']+:[^\s/@"']+@/gi, '$1[redacted]@'],
  // 32+ hex chars (host tokens, provider tokens, hashes that may be secrets).
  [/\b[a-f0-9]{32,}\b/gi, '[redacted-hex]'],
  // A 40-char base64-ish run with upper, lower and digits (AWS secret keys and similar).
  [/(?<![A-Za-z0-9/+=])(?=[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=]))(?=[^\s]*[A-Z])(?=[^\s]*[a-z])(?=[^\s]*\d)[A-Za-z0-9/+]{40}/g, '[redacted-key]'],
];

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface RedactOptions {
  /** The user's home folder: shown as `~`. */
  home?: string | undefined;
  /** Cut to this many characters (after redaction). */
  maxChars?: number | undefined;
}

/** Secrets out, home folder → `~`, other users' home folders → `/Users/~`, length capped. Idempotent. */
export function redact(text: string, opts: RedactOptions = {}): string {
  let out = text;
  if (opts.home && opts.home.length > 1) out = out.replace(new RegExp(escapeRe(opts.home.replace(/\/+$/, '')), 'g'), '~');
  // Other users' folders (names may hold spaces when followed by a slash), and external volumes.
  out = out.replace(/\/(Users|home)\/(?!~(?:\/|\b)|Shared\b)[^/\n"'`]+(?=\/)/gi, '/$1/~');
  out = out.replace(/\/(Users|home)\/(?!~|Shared\b)[^/\s"'`:]+/gi, '/$1/~');
  out = out.replace(/\/Volumes\/(?!~)[^/\n"'`]+(?=\/)/g, '/Volumes/~');
  for (const [re, to] of SECRET_PATTERNS) out = out.replace(re, to);
  out = hideSecrets(out, { mark: '[redacted]' }); // ticket 1909: a password inside a command (`echo … | sudo -S`, `sshpass -p`, `--password`)
  const max = opts.maxChars;
  if (max !== undefined && out.length > max) out = `${out.slice(0, max)}…[+${out.length - max} chars]`;
  return out;
}

/**
 * IDX-1434: what a CLI printed when it failed to start, made safe to show, copy and log. Some CLIs echo their launch line on a failed
 * start: the `--mcp-config` JSON (with each chat's `IDX_CHAT_TOKEN`), env maps and `IDX_*=` values. Those are cut to a short marker,
 * then `redact` removes anything else that looks like a secret. Idempotent.
 */
export const CLI_OUTPUT_HIDDEN = '[hidden]';
export function redactCliOutput(text: string, opts: RedactOptions = {}): string {
  let out = text;
  // A launch flag that carries JSON or a file of server settings: everything up to the next flag goes.
  out = out.replace(/(--(?:mcp-config|settings|mcp-servers?|env))(=|\s+)(?:'[^']*'|"(?:[^"\\]|\\.)*"|\{[\s\S]*?)(?=\s--[A-Za-z]|$)/g, `$1$2${CLI_OUTPUT_HIDDEN}`);
  // An env map inside JSON ("env":{...}), at any depth of one level.
  out = out.replace(/(["']env["']\s*:\s*)\{[^{}]*\}/gi, `$1"${CLI_OUTPUT_HIDDEN}"`);
  // IDX's own per-chat variables, wherever they appear (NAME=value or "NAME":"value").
  out = out.replace(/\b(IDX_[A-Z0-9_]*(?:TOKEN|SECRET|KEY)[A-Z0-9_]*)(=|["']?\s*:\s*["']?)[^\s"',}]+/g, `$1$2${CLI_OUTPUT_HIDDEN}`);
  return redact(out, opts);
}

/** Keeps only allow-listed context keys with short scalar values (redacted). */
export function safeContext(ctx: Record<string, unknown> | undefined, home?: string): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (!ctx) return out;
  for (const key of CONTEXT_KEYS) {
    const v = ctx[key];
    if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
    else if (typeof v === 'string' && v.length > 0) out[key] = redact(v, { home, maxChars: 200 });
  }
  return out;
}

/** An unknown thrown value → message + stack, redacted and capped. Never JSON-dumps the value (it may be content). */
export function describeError(err: unknown, home?: string): { message: string; stack?: string } {
  const E = OBSERVABILITY.errors;
  if (err instanceof Error) {
    const message = redact(`${err.name && err.name !== 'Error' ? `${err.name}: ` : ''}${err.message}`, { home, maxChars: E.messageMaxChars });
    return err.stack ? { message, stack: redact(err.stack, { home, maxChars: E.stackMaxChars }) } : { message };
  }
  if (typeof err === 'string') return { message: redact(err, { home, maxChars: E.messageMaxChars }) };
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
    return { message: redact((err as { message: string }).message, { home, maxChars: E.messageMaxChars }) };
  }
  return { message: `Non-error value thrown (${err === null ? 'null' : typeof err})` };
}

/** Key names whose values are secrets (`authMethod`, `auth` stay: they name a sign-in kind, not a credential). */
const SECRET_KEY = /token|secret|password|passwd|pwd|api_?key|apikey|credential|cookie|private_?key|^authorization$/i;

/** Config for the bundle: any key that names a secret, or any env map, loses its values. */
export function scrubConfig(value: unknown, home?: string, depth = 0): unknown {
  if (depth > 8) return '[depth]';
  if (typeof value === 'string') return redact(value, { home, maxChars: 500 });
  if (Array.isArray(value)) {
    // argv-style: the value after a secret-named flag (`--token abc`) goes too.
    return value.map((v, i) => (i > 0 && typeof value[i - 1] === 'string' && SECRET_KEY.test(value[i - 1] as string) && /^-/.test(value[i - 1] as string) ? '[redacted]' : scrubConfig(v, home, depth + 1)));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY.test(k)) out[k] = '[redacted]';
      else if (/^env$/i.test(k) && v && typeof v === 'object') out[k] = Object.fromEntries(Object.keys(v).map((n) => [n, '[redacted]']));
      else out[k] = scrubConfig(v, home, depth + 1);
    }
    return out;
  }
  return value;
}

// ---- Metrics keys ----

/** A tool / model / kind name safe to store as part of a metric key; anything else is `other`. */
export function metricName(name: string | undefined | null): string {
  if (!name) return 'unknown';
  return OBSERVABILITY.metrics.namePattern.test(name) ? name : 'other';
}

/** Local calendar day `YYYY-MM-DD` of an epoch-ms time (the user's own day boundaries). */
export function localDay(ts: number): string {
  const d = new Date(ts);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const TimingStat = z.object({ count: z.number().int().nonnegative(), avgMs: z.number(), maxMs: z.number(), lastMs: z.number().nullable() });
export type TimingStat = z.infer<typeof TimingStat>;

/** `metrics.week`: one row per day (oldest first) of aggregate counters, plus timing stats over the window. */
export const MetricsWeek = z.object({
  days: z.array(z.object({ day: z.string(), values: z.record(z.string(), z.number()) })),
  timings: z.record(z.string(), TimingStat),
});
export type MetricsWeek = z.infer<typeof MetricsWeek>;

/** Sum of every key that starts with `prefix` across the days (e.g. `prompts.` = all prompts). */
export function sumPrefix(week: Pick<MetricsWeek, 'days'>, prefix: string): number {
  let n = 0;
  for (const d of week.days) for (const [k, v] of Object.entries(d.values)) if (k === prefix || k.startsWith(prefix)) n += v;
  return n;
}

/** Per-suffix totals of keys under `prefix` across the days (e.g. `tools.` → { Bash: 12, Read: 30 }). */
export function groupPrefix(week: Pick<MetricsWeek, 'days'>, prefix: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of week.days) {
    for (const [k, v] of Object.entries(d.values)) {
      if (!k.startsWith(prefix)) continue;
      const name = k.slice(prefix.length);
      out[name] = (out[name] ?? 0) + v;
    }
  }
  return out;
}

export const DiagnosticsInfo = z.object({
  hostVersion: z.string(),
  protocol: z.number().int(),
  nodeVersion: z.string(),
  pid: z.number().int(),
  uptimeMs: z.number(),
  memory: z.object({ rssBytes: z.number(), heapUsedBytes: z.number() }),
  sessions: z.object({ total: z.number().int(), live: z.number().int(), working: z.number().int() }),
  terminals: z.number().int(),
  sdk: z.record(z.string(), z.string()),
  dbBytes: z.number(),
});
export type DiagnosticsInfo = z.infer<typeof DiagnosticsInfo>;

// ---- IDX-496 usage ledger ----

/** `usage.status`: whether the ledger records, and how much it holds. Counts only. */
export const UsageStatus = z.object({
  enabled: z.boolean(),
  rows: z.number().int().nonnegative(),
  /** Local day (YYYY-MM-DD) of the oldest row; null when empty. */
  since: z.string().nullable(),
});
export type UsageStatus = z.infer<typeof UsageStatus>;

/** One row of the daily rollup (the `usage_daily` view): per day x CLI x pool x account x model x fast. Null sums = never reported. */
export const UsageDailyRow = z.object({
  day: z.string(),
  cli: z.string(),
  pool: z.string().nullable(),
  accountId: z.string().nullable(),
  model: z.string().nullable(),
  fast: z.boolean().nullable(),
  turns: z.number().int().nonnegative(),
  inTotal: z.number().nullable(),
  cacheRead: z.number().nullable(),
  cacheWrite: z.number().nullable(),
  out: z.number().nullable(),
  reasoning: z.number().nullable(),
  costCliUsd: z.number().nullable(),
  costEstimatedUsd: z.number().nullable(),
  unpricedTurns: z.number().int().nonnegative(),
});
export type UsageDailyRow = z.infer<typeof UsageDailyRow>;

// ---- IDX-747 P4 usage page ----

/** One chat's use of one account over a period (`usage.eaters`). Null = not reported, never 0. `sharePercent` is IDX's own split (Estimated). */
export const UsageEater = z.object({
  sessionId: z.string(),
  accountId: z.string().nullable(),
  cli: z.string().nullable(),
  turns: z.number().int().nonnegative(),
  tokens: z.number().nonnegative().nullable(),
  costUsd: z.number().nonnegative().nullable(),
  /** Points of the weekly window this chat is credited with (null = no plan readings to split). */
  sharePercent: z.number().nonnegative().nullable(),
  lastTs: z.number(),
});
export type UsageEater = z.infer<typeof UsageEater>;
/** IDX-626: per-chat and per-day cost from the ledger. A null dollar means no CLI-reported cost, never a guess of 0. */
export const UsageCostBar = z.object({
  chatUsd: z.number().nullable(),
  dayUsd: z.number().nullable(),
  chatTurns: z.number().int().nonnegative(),
  dayTurns: z.number().int().nonnegative(),
  chatUnpriced: z.number().int().nonnegative(),
  dayUnpriced: z.number().int().nonnegative(),
  chatTokens: z.number().nullable(),
  dayTokens: z.number().nullable(),
});
export type UsageCostBar = z.infer<typeof UsageCostBar>;

/** ticket 1937: one helper's own figures. null = a reply left it out. */
export const UsageHelperRow = z.object({ helperId: z.string(), model: z.string().nullable(), tokensIn: z.number().nullable(), tokensOut: z.number().nullable(), estUsd: z.number().nullable() }).strict();
export type UsageHelperRow = z.infer<typeof UsageHelperRow>;

export const UsageEaters = z.object({
  rows: z.array(UsageEater),
  /** Per account: points the window rose in stretches no recorded chat ran in. */
  unassigned: z.array(z.object({ accountId: z.string(), percent: z.number().nonnegative() })),
});
export type UsageEaters = z.infer<typeof UsageEaters>;

export interface ReadingPoint { percent: number; resetsAt?: number | undefined; at: number }
export interface TurnPoint { sessionId: string; at: number; tokens: number }

/**
 * Splits each rise in a window's percent across the chats that ran in the gap between two readings, weighted by their tokens. A gap with no
 * chat in it is `unassigned`; a fall (the window reset) or a change of reset time starts over and credits nobody. Readings oldest first.
 */
export function attributeShares(readings: readonly ReadingPoint[], turns: readonly TurnPoint[]): { bySession: Map<string, number>; unassigned: number } {
  const bySession = new Map<string, number>();
  let unassigned = 0;
  for (let i = 1; i < readings.length; i++) {
    const a = readings[i - 1]!;
    const b = readings[i]!;
    const delta = b.percent - a.percent;
    if (delta <= 0 || a.resetsAt !== b.resetsAt) continue;
    const inGap = turns.filter((t) => t.at > a.at && t.at <= b.at && t.tokens > 0);
    const total = inGap.reduce((n, t) => n + t.tokens, 0);
    if (total <= 0) { unassigned += delta; continue; }
    for (const t of inGap) bySession.set(t.sessionId, (bySession.get(t.sessionId) ?? 0) + (delta * t.tokens) / total);
  }
  return { bySession, unassigned };
}

export type RunOut = { kind: 'fine' } | { kind: 'runs-out'; at: number } | { kind: 'unknown' };

/**
 * When a window would reach 100% at the pace of the last day's readings (same reset time only). `fine` = it resets first, or usage is not rising.
 * `unknown` = fewer than two readings far enough apart. Estimated: the caller marks it so.
 */
export function projectRunOut(o: { percent: number | undefined; resetsAt: number | undefined; now: number; readings: readonly ReadingPoint[] }): RunOut {
  if (o.percent === undefined) return { kind: 'unknown' };
  if (o.percent >= 100) return { kind: 'runs-out', at: o.now };
  const same = o.readings.filter((r) => r.resetsAt === o.resetsAt && r.at >= o.now - USAGE_PAGE.projectionLookbackMs && r.at <= o.now);
  const first = same[0];
  const last = same.at(-1);
  if (!first || !last || last.at - first.at < USAGE_PAGE.projectionMinSpanMs) return { kind: 'unknown' };
  const rate = (last.percent - first.percent) / (last.at - first.at); // points per ms
  if (rate <= 0) return { kind: 'fine' };
  const at = o.now + (100 - o.percent) / rate;
  return o.resetsAt !== undefined && at >= o.resetsAt ? { kind: 'fine' } : { kind: 'runs-out', at };
}

/** Credit left (start balance minus cost since) and the day it would run out at the recent average per day. Null average = no spend yet. */
export function creditOutlook(o: { start: number; spent: number; spentLastDays: number; days: number; now: number }): { left: number; runsOutAt: number | null; perDay: number | null } {
  const left = Math.max(0, o.start - o.spent);
  const perDay = o.spentLastDays > 0 ? o.spentLastDays / o.days : null;
  return { left, perDay, runsOutAt: perDay === null ? null : o.now + (left / perDay) * DAY_MS };
}

// ---- IDX-709 daily real-CLI check ----

/** One CLI's result in a real-CLI check. Counts, versions and a short reply only; never a chat. */
export const SmokeCliResult = z.object({
  cli: z.string(),
  status: z.enum(['pass', 'fail', 'signed-out', 'timeout', 'missing']),
  version: z.string().nullable(),
  ms: z.number().nonnegative(),
  /** The first characters of what the CLI answered, or why it failed. */
  detail: z.string(),
  /** Version against what IDX was verified on: newer = "check harness"; unknown = no baseline to compare. */
  harness: z.enum(['verified', 'newer', 'older', 'unknown']),
});
export type SmokeCliResult = z.infer<typeof SmokeCliResult>;
export const SmokeRun = z.object({ at: z.number(), results: z.array(SmokeCliResult) });
export type SmokeRun = z.infer<typeof SmokeRun>;
/** `smoke.last`: whether the daily check is on and the recent runs, newest first. */
export const SmokeStatus = z.object({ enabled: z.boolean(), runs: z.array(SmokeRun) });
export type SmokeStatus = z.infer<typeof SmokeStatus>;

// ---- IDX-972 Usage page: Activity panel (`usage.activity`, `usage.activityExport`) ----

/** ticket 1165 (wave 4): `account` groups by the account (profile) that ran the turn; its label is the profile's own label. */
/** ticket 1602: `work` groups the chats by the thread of work (work list item) they are linked to; a chat linked to none is the unknown row. */
export const ACTIVITY_GROUPS = ['day', 'cli', 'project', 'model', 'chat', 'account', 'work'] as const;
export const ActivityGroupBy = z.enum(ACTIVITY_GROUPS);
export type ActivityGroupBy = z.infer<typeof ActivityGroupBy>;

/** What to count. Every list is an "any of"; leave a field out for no limit. Read-only: the query never changes a row. */
export const ActivityQuery = z.object({
  sinceMs: z.number().int().nonnegative(),
  /** Exclusive end; absent = now. */
  untilMs: z.number().int().nonnegative().optional(),
  groupBy: ActivityGroupBy,
  cli: z.array(z.string().max(60)).max(40).optional(),
  projectId: z.array(z.string().max(80)).max(40).optional(),
  model: z.array(z.string().max(120)).max(40).optional(),
  accountId: z.array(z.string().max(80)).max(40).optional(),
  /** Plan accounts or pay-per-token accounts. */
  billing: z.enum(['plan', 'metered']).optional(),
  /** The chat's status right now (the ledger keeps no status per turn). */
  status: z.array(z.enum(['idle', 'working', 'needs_you', 'done', 'error'])).max(5).optional(),
  /** Only turns that took at least this long. */
  minDurationMs: z.number().int().nonnegative().optional(),
  /** Only chats whose CLI-reported cost in the period (with the other filters) is at least this. */
  minCostUsd: z.number().nonnegative().optional(),
  ticket: z.string().max(40).optional(),
  /** Only chats that are in Bypass mode now. */
  bypassOnly: z.boolean().optional(),
  sessionId: z.string().max(80).optional(),
  /** Ticket 1526: `app` = chats run in the app (the ledger); `mac` = the ledger plus the chats the agents saved on this Mac, counted once. Absent = `app`. */
  scope: z.enum(['app', 'mac']).optional(),
  /** Rows returned (totals always cover every row). */
  limit: z.number().int().min(1).max(1000).optional(),
});
export type ActivityQuery = z.infer<typeof ActivityQuery>;

/** Sums over a set of turns. Null = no turn reported it (never 0). */
export const ActivityTotals = z.object({
  turns: z.number().int().nonnegative(),
  chats: z.number().int().nonnegative(),
  inTotal: z.number().nullable(),
  cacheRead: z.number().nullable(),
  cacheWrite: z.number().nullable(),
  out: z.number().nullable(),
  reasoning: z.number().nullable(),
  /** Dollars the CLIs reported. Null = none reported. */
  costCliUsd: z.number().nullable(),
  /** Turns with no CLI-reported cost. */
  unpricedTurns: z.number().int().nonnegative(),
  durationMs: z.number().nullable(),
  errorChats: z.number().int().nonnegative(),
  /** Ticket 1526: of `chats`, how many are saved chats from outside the app (whole-Mac scope only). */
  outsideChats: z.number().int().nonnegative().optional(),
});
export type ActivityTotals = z.infer<typeof ActivityTotals>;

export const ActivityRow = ActivityTotals.extend({
  /** The group's value ('' = unknown). */
  key: z.string(),
  label: z.string().nullable(),
  lastTs: z.number(),
  /** Chat rows (and project rows) only. */
  projectId: z.string().nullable().optional(),
  projectName: z.string().nullable().optional(),
  cli: z.string().nullable().optional(),
  status: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  /** Ticket 1526: a row of saved chats from outside the app (chat rows: one saved chat; its `key` is `outside:<agent>:<id>`). */
  outside: z.boolean().optional(),
  /** Ticket 1526: an outside chat row's working folder (a project row for a folder that is no project: `folder:<path>` key). */
  folder: z.string().nullable().optional(),
  /** Ticket 1526: an outside chat row's id in Past chats, when that index has met it (the reader opens it). */
  openId: z.string().optional(),
});
export type ActivityRow = z.infer<typeof ActivityRow>;

export const ActivityResult = z.object({
  rows: z.array(ActivityRow),
  /** Groups before the row limit. */
  rowCount: z.number().int().nonnegative(),
  totals: ActivityTotals,
  /** The same filters over the equal period just before; null when nothing was recorded then. */
  previous: ActivityTotals.nullable(),
  /** Output tokens and CLI-reported cost per day and CLI, oldest first (the bars). */
  days: z.array(z.object({ day: z.string(), cli: z.string(), out: z.number().nullable(), turns: z.number().int(), /** ticket 1165: dollars the CLI reported that day for this CLI; null = none reported (never 0). */ costCliUsd: z.number().nullable().default(null) })),
  /** Everything the ledger has seen, for the filter menus (new CLIs appear here by themselves). */
  options: z.object({
    cli: z.array(z.string()),
    project: z.array(z.object({ id: z.string(), name: z.string().nullable() })),
    model: z.array(z.string()),
  }),
  /** What the numbers cover: only chats run in the app, unless some rows were imported. */
  coverage: z.object({ rows: z.number().int().nonnegative(), since: z.string().nullable(), imported: z.number().int().nonnegative() }),
  /** Ticket 1526: whole-Mac scope only. Saved chats counted, and how many of them record no tokens, by agent. */
  mac: z.object({ outsideChats: z.number().int().nonnegative(), withoutTokens: z.record(z.string(), z.number().int().nonnegative()) }).optional(),
});
export type ActivityResult = z.infer<typeof ActivityResult>;

export const ActivityExportParams = z.object({
  query: ActivityQuery,
  format: z.enum(['csv', 'json']),
  /** The filter in words, written as the first line of the file. */
  filterText: z.string().max(400),
});
export type ActivityExportParams = z.infer<typeof ActivityExportParams>;

/** Ticket 1526: where the whole-Mac index stands. `labs-off` = the Labs switch is off, nothing is read. */
export const MacActivityStatus = z.object({
  state: z.enum(['labs-off', 'idle', 'reading', 'ready']),
  /** Saved chats up to date / saved chats found. Not set before the first listing. */
  done: z.number().int().nonnegative().nullable(),
  total: z.number().int().nonnegative().nullable(),
  lastPassAt: z.number().nullable(),
  /** Agents whose store could not be read, named. */
  unreadable: z.array(z.string()),
  /** IDX-1629: the first day any saved chat holds a record for (All time starts there when it is earlier than the app's own record). Absent from an older host. */
  firstDay: z.string().nullable().optional(),
  /** IDX-1629: the saved chats found per agent (`chats`), how many of them an app chat holds (`inApp`, counted by the per-reply record) and how many of the rest record tokens. */
  agents: z.array(z.object({ cli: z.string(), chats: z.number().int().nonnegative(), inApp: z.number().int().nonnegative(), withTokens: z.number().int().nonnegative() })).optional(),
});
export type MacActivityStatus = z.infer<typeof MacActivityStatus>;
