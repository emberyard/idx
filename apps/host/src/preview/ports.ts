import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface ListenPort { pid: number; port: number; address: string }

/** One `lsof -nP -iTCP -sTCP:LISTEN` line. The command name is the first field and the pid is the second. */
export function parseLsofListen(text: string): ListenPort[] {
  const out: ListenPort[] = [];
  for (const line of text.split('\n')) {
    const match = line.match(/^\S+\s+(\d+)\s+.*\sTCP\s+(\S+):(\d+)\s+\(LISTEN\)/);
    if (!match) continue;
    const port = Number(match[3]);
    const pid = Number(match[1]);
    if (!Number.isInteger(port) || !Number.isInteger(pid)) continue;
    out.push({ pid, port, address: match[2]! });
  }
  return out;
}

/** `ps -o pid=,pgid=` lines. */
export function parsePsGroups(text: string): Map<number, number> {
  const map = new Map<number, number>();
  for (const line of text.split('\n')) {
    const match = line.trim().match(/^(\d+)\s+(\d+)$/);
    if (!match) continue;
    map.set(Number(match[1]), Number(match[2]));
  }
  return map;
}

/** Keep listeners whose process group is one this host started. */
export function filterListenPorts(listens: readonly ListenPort[], pgidByPid: ReadonlyMap<number, number>, leaders: ReadonlySet<number>): ListenPort[] {
  const seen = new Set<number>();
  const out: ListenPort[] = [];
  for (const row of listens) {
    const pgid = pgidByPid.get(row.pid);
    if (pgid === undefined || !leaders.has(pgid)) continue;
    if (seen.has(row.port)) continue;
    seen.add(row.port);
    out.push(row);
  }
  return out;
}

type Run = (file: string, args: string[]) => Promise<{ stdout: string }>;

async function defaultRun(file: string, args: string[]): Promise<{ stdout: string }> {
  const result = await execFileAsync(file, args, { timeout: 3_000, windowsHide: true, maxBuffer: 4_000_000 });
  return { stdout: String(result.stdout ?? '') };
}

/** Ports of this host's child groups. Missing `lsof` or `ps` yields an empty list, not an error. */
export async function listChildListenPorts(leaders: readonly { pid: number }[], run: Run = defaultRun): Promise<ListenPort[]> {
  if (leaders.length === 0) return [];
  try {
    const [lsof, ps] = await Promise.all([
      run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN']),
      run('ps', ['-ax', '-o', 'pid=,pgid=']),
    ]);
    return filterListenPorts(parseLsofListen(lsof.stdout), parsePsGroups(ps.stdout), new Set(leaders.map((leader) => leader.pid)));
  } catch {
    return [];
  }
}
