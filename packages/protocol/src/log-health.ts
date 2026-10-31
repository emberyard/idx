/**
 * Ticket 521: Settings > Diagnostics > Log health. Turns log lines (host.jsonl / main.jsonl) and error records into groups:
 * warnings and errors in a time range, one row per message with counts, first and last seen and a plain explanation where known.
 * Pure: the host reads the files and passes the text in.
 */
import { HEALTH } from './config.js';
import { REPEAT_SUFFIX, logKey } from './log-dedupe.js';
import type { ErrorRecord } from './observability.js';

export interface HealthGroup {
  level: 'warn' | 'error';
  message: string;
  count: number;
  firstTs: number;
  lastTs: number;
  explanation: string | null;
}

export function explain(message: string): string | null {
  for (const e of HEALTH.explanations) if (e.pattern.test(message)) return e.text;
  return null;
}

interface Acc { level: 'warn' | 'error'; message: string; count: number; firstTs: number; lastTs: number }

export function summarizeHealth(input: { lines: readonly string[]; errors?: readonly ErrorRecord[] }, now: number, windowMs: number): HealthGroup[] {
  const since = now - windowMs;
  const groups = new Map<string, Acc>();
  const add = (level: 'warn' | 'error', message: string, errText: string, count: number, first: number, last: number): void => {
    const key = `${level}\u0000${logKey(message, errText)}`;
    const shown = errText ? `${message}: ${errText}` : message;
    const g = groups.get(key);
    if (!g) groups.set(key, { level, message: shown, count, firstTs: first, lastTs: last });
    else { g.count += count; g.firstTs = Math.min(g.firstTs, first); g.lastTs = Math.max(g.lastTs, last); }
  };
  for (const line of input.lines) {
    if (!line) continue;
    let o: Record<string, unknown>;
    try { o = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
    if (o.level !== 'warn' && o.level !== 'error') continue;
    const ts = typeof o.ts === 'string' ? Date.parse(o.ts) : NaN;
    if (!Number.isFinite(ts) || ts < since || ts > now + HEALTH.windows.hour) continue;
    const msg = typeof o.msg === 'string' ? o.msg.replace(REPEAT_SUFFIX, '') : '';
    if (!msg) continue;
    const err = o.err && typeof o.err === 'object' && typeof (o.err as { message?: unknown }).message === 'string' ? (o.err as { message: string }).message : '';
    const repeats = typeof o.repeats === 'number' && o.repeats > 0 ? o.repeats : 0;
    // A count line is the repeats of an earlier line (already counted once); it carries only the extra occurrences.
    add(o.level, msg, err, repeats > 0 ? repeats : 1, ts, ts);
  }
  for (const r of input.errors ?? []) {
    const last = r.lastTs ?? r.ts;
    if (last < since) continue;
    add('error', `${r.component}: ${r.message}`, '', r.count, r.ts, last);
  }
  return [...groups.values()]
    .sort((a, b) => b.count - a.count || b.lastTs - a.lastTs)
    .slice(0, HEALTH.read.maxGroups)
    .map((g) => ({ ...g, explanation: explain(g.message) }));
}
