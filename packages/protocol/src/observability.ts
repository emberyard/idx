/**
 * IDX-67 observability, the pure half (browser-safe: no node built-ins). Redaction, the error-record shape and the
 * metric key rules shared by main, host and renderer. The file writers live in `./log-file` (node only).
 *
 * Privacy rule: these records hold *where* and *what kind* of failure, never content. No prompt or answer text, no
 * tool input, no file contents, no secrets. A record's `context` keeps ids only (allow-listed keys).
 */
import { z } from 'zod';
import { OBSERVABILITY } from './config.js';

export const LogLevel = z.enum(['debug', 'info', 'warn', 'error']);
export type LogLevel = z.infer<typeof LogLevel>;

/** Context keys a record may carry: ids and kinds only. Anything else is dropped. */
export const CONTEXT_KEYS = ['sessionId', 'projectId', 'windowId', 'terminalId', 'kind', 'method', 'code', 'pid', 'signal', 'exitCode', 'restarts', 'reason', 'url'] as const;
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

/** Secret-looking values: provider keys, bearer/basic auth, JWTs, token/key/secret/password assignments, URL creds. */
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bsk-ant-[A-Za-z0-9_-]{8,}/g, '[redacted-key]'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '[redacted-key]'],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, '[redacted-key]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{16,}/g, '[redacted-key]'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, '[redacted-key]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[redacted-key]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, '[redacted-jwt]'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]'],
  [/([?&](?:token|key|access_token|api_key|apikey|auth|sig|signature|password)=)[^&\s"']+/gi, '$1[redacted]'],
  [/(\b[A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIAL)S?[A-Za-z0-9_]*\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi, '$1[redacted]'],
  [/("(?:token|secret|password|apiKey|api_key|accessToken|refreshToken|authorization|key)"\s*:\s*)"[^"]*"/gi, '$1"[redacted]"'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@]+:[^\s/@]+@/gi, '$1[redacted]@'],
  // 32+ hex chars (host tokens, provider tokens, hashes that may be secrets).
  [/\b[a-f0-9]{32,}\b/gi, '[redacted-hex]'],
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
  out = out.replace(/\/Users\/(?!~|Shared\b)[^/\s"'`:]+/g, '/Users/~');
  for (const [re, to] of SECRET_PATTERNS) out = out.replace(re, to);
  const max = opts.maxChars;
  if (max !== undefined && out.length > max) out = `${out.slice(0, max)}…[+${out.length - max} chars]`;
  return out;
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

/** Config for the bundle: any key that names a secret, or any env map, loses its values. */
export function scrubConfig(value: unknown, home?: string, depth = 0): unknown {
  if (depth > 8) return '[depth]';
  if (typeof value === 'string') return redact(value, { home, maxChars: 500 });
  if (Array.isArray(value)) return value.map((v) => scrubConfig(v, home, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/token|secret|password|passwd|api_?key|credential|auth|cookie|private/i.test(k)) out[k] = '[redacted]';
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
