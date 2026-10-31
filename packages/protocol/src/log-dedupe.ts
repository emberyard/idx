/**
 * Ticket 521: the same log line, once. A message that repeats inside `HEALTH.dedupe.windowMs` is written the first time and then
 * counted; when the window ends one more line carries the count (`[×N in Ss]` in the message, `repeats: N` as a field). Warnings and
 * errors that repeat past `HEALTH.notice.afterRepeats` also call `onRepeat` once per cooldown, so the app can say so.
 * Pure: no files, no timers (the host calls `sweep`); numbers and ids in a message do not make it a different message.
 */
import { HEALTH } from './config.js';
import type { LogFields, JsonLog } from './log-file.js';
import type { LogLevel } from './observability.js';

/** The message without the parts that change between repeats: numbers, ids, hex, quoted paths. */
export function logKey(message: string, errText = ''): string {
  const text = errText ? `${message} :: ${errText}` : message;
  return text
    .replace(/(^|[\s'"(=:])(?:~|\.{1,2})?\/[\w.\-@~/%+]+/g, '$1<path>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '#')
    .replace(/\b[0-9a-f]{12,}\b/gi, '#')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, HEALTH.dedupe.keyMaxChars);
}

/** The ` [×N in Ss]` tail a count line carries. */
export function repeatSuffix(n: number, windowMs: number): string {
  return ` [×${n} in ${Math.max(1, Math.round(windowMs / 1000))}s]`;
}
export const REPEAT_SUFFIX = / \[×\d+ in \d+s\]$/;

export interface RepeatNotice { level: LogLevel; key: string; message: string; count: number; firstTs: number; lastTs: number }

interface Entry { level: LogLevel; message: string; fields: LogFields | undefined; first: number; last: number; repeats: number }

export type DedupingLog = JsonLog & { sweep: () => void; flush: () => void };

function errTextOf(fields: LogFields | undefined): string {
  const e = fields?.err;
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object' && 'message' in e && typeof (e as { message: unknown }).message === 'string') return (e as { message: string }).message;
  return '';
}

export function createDedupingLogger(inner: JsonLog, opts: { now?: () => number; onRepeat?: (n: RepeatNotice) => void; windowMs?: number } = {}): DedupingLog {
  const now = opts.now ?? Date.now;
  const windowMs = opts.windowMs ?? HEALTH.dedupe.windowMs;
  const entries = new Map<string, Entry>();
  const noticed = new Map<string, number>();

  const flushEntry = (e: Entry): void => {
    if (e.repeats === 0) return;
    // The count line repeats the error's words, not its stack (the first line has that).
    const err = e.fields?.err === undefined ? {} : { err: errTextOf(e.fields) };
    inner(e.level, `${e.message}${repeatSuffix(e.repeats, Math.max(windowMs, e.last - e.first))}`, { ...(e.fields ?? {}), ...err, repeats: e.repeats });
    e.repeats = 0;
  };

  const log = ((level: LogLevel, message: string, fields?: LogFields): void => {
    const t = now();
    const key = `${level}\u0000${logKey(message, errTextOf(fields))}`;
    const e = entries.get(key);
    if (e && t - e.first < windowMs) {
      e.repeats += 1; e.last = t;
      if (level === 'warn' || level === 'error') {
        const total = e.repeats + 1;
        const lastNotice = noticed.get(key);
        if (total >= HEALTH.notice.afterRepeats && (lastNotice === undefined || t - lastNotice >= HEALTH.notice.cooldownMs)) {
          noticed.set(key, t);
          if (noticed.size > HEALTH.notice.maxKeys) noticed.delete(noticed.keys().next().value as string);
          try { opts.onRepeat?.({ level, key: key.split('\u0000')[1]!, message, count: total, firstTs: e.first, lastTs: t }); } catch { /* a notice never breaks logging */ }
        }
      }
      return;
    }
    if (e) { flushEntry(e); entries.delete(key); }
    if (entries.size >= HEALTH.dedupe.maxKeys) { // bounded: the oldest key leaves with its count written
      const oldest = entries.keys().next().value as string;
      flushEntry(entries.get(oldest)!); entries.delete(oldest);
    }
    entries.set(key, { level, message, fields, first: t, last: t, repeats: 0 });
    inner(level, message, fields);
  }) as DedupingLog;

  log.sweep = () => {
    const t = now();
    for (const [k, e] of entries) if (t - e.first >= windowMs) { flushEntry(e); entries.delete(k); }
  };
  log.flush = () => { for (const e of entries.values()) flushEntry(e); entries.clear(); };
  return log;
}
