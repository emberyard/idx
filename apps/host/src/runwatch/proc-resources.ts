import { execFile } from 'node:child_process';
import { RUN_WATCH } from '@idx/protocol/config-run-watch';

/** ticket 1792: what one known pid is using right now. A figure that could not be read is null (never 0); ports is empty when none is listening. */
export interface PidResource { pid: number; cpuPct: number | null; rssBytes: number | null; ports: number[]; /** IDX-1912: the ports reachable from other machines on the network; absent = could not look. */ open?: number[] }

const KB = 1024;

/** `ps -o pid=,pcpu=,rss=` for exactly the given pids. Pure, so a test reads it. */
export function parsePsResources(text: string): Map<number, { cpuPct: number; rssBytes: number }> {
  const out = new Map<number, { cpuPct: number; rssBytes: number }>();
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+([\d.]+)\s+(\d+)\s*$/.exec(line);
    if (m) out.set(Number(m[1]), { cpuPct: Number(m[2]), rssBytes: Number(m[3]) * KB });
  }
  return out;
}

/** `lsof -Fpn` output (p<pid> then n<addr:port> lines) to the listening ports per pid. */
export function parseLsofPorts(text: string): Map<number, number[]> {
  const out = new Map<number, number[]>();
  let pid: number | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) { pid = Number(line.slice(1)); continue; }
    if (line.startsWith('n') && pid !== null && Number.isInteger(pid)) {
      const m = /:(\d{1,5})$/.exec(line);
      if (m) {
        const list = out.get(pid) ?? [];
        const port = Number(m[1]);
        if (!list.includes(port)) list.push(port);
        out.set(pid, list.sort((a, b) => a - b));
      }
    }
  }
  return out;
}

/** Loopback, and Tailscale's own range (the person's own devices): not "the network". */
const PRIVATE = /^(?:127\.|localhost$|\[::1\]$|\[::ffff:127\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\[fd7a:115c:)/;
/** IDX-1912: of the same `lsof` output, the ports per pid that listen on every address or on a network address of this Mac. */
export function parseLsofOpen(text: string): Map<number, number[]> {
  const kept: string[] = [];
  for (const line of text.split('\n')) {
    if (line.startsWith('n') && PRIVATE.test(line.slice(1, line.lastIndexOf(':')))) continue;
    kept.push(line);
  }
  return parseLsofPorts(kept.join('\n'));
}

const run = (file: string, args: string[]): Promise<string | null> => new Promise((done) => {
  execFile(file, args, { timeout: RUN_WATCH.view.probeTimeoutMs, maxBuffer: 1_000_000 }, (err, stdout) => done(err && !stdout ? null : String(stdout)));
});

/**
 * The processor, memory and listening ports of THESE pids only: one `ps -p` and one `lsof -p`, both with fixed arguments and integer pids (never a
 * shell, never a scan of other processes). Read-only. `lsof` exits 1 when nothing listens, so its output is used whatever the exit code.
 */
export async function readPidResources(pids: readonly number[]): Promise<PidResource[]> {
  const ids = [...new Set(pids)].filter((p) => Number.isInteger(p) && p > 1).slice(0, RUN_WATCH.view.pidsMax);
  if (ids.length === 0) return [];
  const list = ids.join(',');
  const [ps, lsof] = await Promise.all([run('/bin/ps', ['-o', 'pid=,pcpu=,rss=', '-p', list]), run('/usr/sbin/lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-Fpn', '-p', list])]);
  const usage = ps === null ? new Map<number, { cpuPct: number; rssBytes: number }>() : parsePsResources(ps);
  const ports = lsof === null ? new Map<number, number[]>() : parseLsofPorts(lsof);
  const open = lsof === null ? null : parseLsofOpen(lsof);
  return ids.map((pid) => ({ pid, cpuPct: usage.get(pid)?.cpuPct ?? null, rssBytes: usage.get(pid)?.rssBytes ?? null, ports: ports.get(pid) ?? [], ...(open ? { open: open.get(pid) ?? [] } : {}) }));
}
