import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { HEALTH, OBSERVABILITY, type IdxPaths } from '@idx/protocol/config';
import { explain, summarizeHealth } from '@idx/protocol/log-health';
import type { RepeatNotice } from '@idx/protocol/log-dedupe';
import type { ErrorStore } from '@idx/protocol/log-file';
import type { HealthNotice, HealthSummary } from '@idx/protocol/schemas';

/** The newest `maxBytes` of a file as lines (the first, possibly cut, line is dropped). Missing file = none. */
function tailLines(path: string, maxBytes: number): string[] {
  let fd = -1;
  try {
    const size = statSync(path).size;
    const len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    fd = openSync(path, 'r');
    readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');
    return size > len ? lines.slice(1) : lines;
  } catch { return []; } finally { if (fd >= 0) { try { closeSync(fd); } catch { /* closed */ } } }
}

/**
 * Ticket 521: Settings > Diagnostics > Log health. Reads `logs/host.jsonl`, `logs/main.jsonl` (and their rotated files that can still
 * hold lines in the range) and the error records; never writes. `notice` turns a repeat report from the log de-duplicator into the
 * `health.notice` broadcast, only while the Labs switch allows it (checked at the moment it fires).
 */
export class HealthService {
  constructor(private readonly deps: { paths: IdxPaths; errors: ErrorStore; now: () => number; allowed: () => boolean; broadcast: (n: HealthNotice) => void }) {}

  summary(window: 'hour' | 'day'): HealthSummary {
    const now = this.deps.now();
    const windowMs = HEALTH.windows[window];
    const lines: string[] = [];
    let names: string[] = [];
    try { names = readdirSync(this.deps.paths.logs); } catch { /* no logs yet */ }
    for (const base of [OBSERVABILITY.log.hostFile, OBSERVABILITY.log.mainFile]) {
      for (const n of names) {
        if (n !== base && !n.startsWith(`${base}.`)) continue;
        const p = join(this.deps.paths.logs, n);
        try { if (now - statSync(p).mtimeMs > windowMs + HEALTH.windows.hour) continue; } catch { continue; } // last written before the range began
        lines.push(...tailLines(p, HEALTH.read.maxBytesPerFile));
      }
    }
    const errors = this.deps.errors.list(OBSERVABILITY.errors.maxRecords);
    return { window, now, groups: summarizeHealth({ lines, errors }, now, windowMs) };
  }

  notice(n: RepeatNotice): void {
    if (!this.deps.allowed()) return;
    this.deps.broadcast({ level: n.level === 'error' ? 'error' : 'warn', message: n.message.slice(0, OBSERVABILITY.errors.messageMaxChars), count: n.count, explanation: explain(n.message) });
  }
}
