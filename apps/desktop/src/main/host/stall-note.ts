import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { HEALTH } from '@idx/protocol/config';

/**
 * IDX-1601: what the desktop adds to its "host unresponsive; kill -9 and restart" line. The host's own stall watch (a second thread) writes
 * "event loop blocked for over 2.0 s inside <call or task>" to `host.jsonl` while the host is still stuck; this reads the newest such line
 * (written in the last `HEALTH.loopWatch.killLookbackMs`) and the calls this app itself is waiting on. Names and times only.
 */
export function lastStallLine(text: string, now: number, lookbackMs: number = HEALTH.loopWatch.killLookbackMs): string | null {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const ln = lines[i]!;
    if (!ln.includes('event loop blocked') && !ln.includes('event loop was blocked')) continue;
    try {
      const j = JSON.parse(ln) as { ts?: string; msg?: string };
      const at = j.ts ? Date.parse(j.ts) : NaN;
      if (typeof j.msg === 'string' && Number.isFinite(at) && now - at <= lookbackMs) return j.msg;
    } catch { /* a cut line */ }
    return null;
  }
  return null;
}

/** The end of a file as text (the whole file when it is smaller than `bytes`); '' when it cannot be read. */
export function tailOf(file: string, bytes: number = HEALTH.loopWatch.tailBytes): string {
  try {
    const size = statSync(file).size;
    const start = Math.max(0, size - bytes);
    const fd = openSync(file, 'r');
    try {
      const buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      return buf.toString('utf8');
    } finally { closeSync(fd); }
  } catch { return ''; }
}

export function stallNote(hostLogFile: string, waitingOn: string, now: number = Date.now()): string {
  const parts: string[] = [];
  const line = lastStallLine(tailOf(hostLogFile), now);
  parts.push(line ? `the host said: ${line}` : 'the host wrote no stall line in the last 2 minutes');
  if (waitingOn) parts.push(`this app was waiting on ${waitingOn}`);
  return parts.join('; ');
}

/** IDX-1861: did the host's stall watch report a blocked event loop in the last `HEALTH.loopWatch.killLookbackMs`? */
export function hasRecentStall(hostLogFile: string, now: number = Date.now()): boolean {
  return lastStallLine(tailOf(hostLogFile), now) !== null;
}
