import { execFile } from 'node:child_process';
import { LIFECYCLE } from '@idx/protocol/config';

/** One row of `ps -axo pid=,ppid=,command=`. */
export interface ProcRow { pid: number; ppid: number; command: string }

export function parsePs(out: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] ?? '' });
  }
  return rows;
}

const SDK_MODE = /--output-format[= ]stream-json/;
const SESSION_ARG = /--(?:resume|session-id)[= ]([0-9a-zA-Z-]+)/;

/**
 * Polish A: Claude CLI processes a previous host left behind. When a host is killed hard (SIGKILL after an unresponsive
 * ping, a crash), the CLIs it spawned are re-parented to launchd and keep running; the next host then resumed the same
 * chats again, so one chat had two (or more) CLIs. An orphan here = parent is launchd (ppid 1), SDK stream-json mode,
 * and its `--resume` / `--session-id` is one of THIS data dir's chats. Anything else (a terminal `claude`, another
 * app's agent, another data dir's chats) is never touched.
 */
export function findOrphans(rows: readonly ProcRow[], providerSessionIds: ReadonlySet<string>): ProcRow[] {
  return rows.filter((r) => {
    if (r.ppid !== 1 || !SDK_MODE.test(r.command)) return false;
    const id = SESSION_ARG.exec(r.command)?.[1];
    return id !== undefined && providerSessionIds.has(id);
  });
}

export interface ReapDeps {
  ps?: () => Promise<string>;
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  log: (msg: string) => void;
}

const defaultPs = (): Promise<string> => new Promise((resolve) => {
  execFile('ps', ['-axo', 'pid=,ppid=,command='], { maxBuffer: LIFECYCLE.orphanScanMaxBytes }, (err, stdout) => resolve(err ? '' : stdout));
});

/** SIGTERMs this data dir's orphaned CLIs (best effort; a failure is logged, never thrown). Returns the pids. */
export async function reapOrphans(providerSessionIds: ReadonlySet<string>, deps: ReapDeps): Promise<number[]> {
  if (providerSessionIds.size === 0 || process.platform === 'win32') return [];
  try {
    const orphans = findOrphans(parsePs(await (deps.ps ?? defaultPs)()), providerSessionIds);
    const kill = deps.kill ?? ((pid, sig) => process.kill(pid, sig));
    const killed: number[] = [];
    for (const o of orphans) {
      try { kill(o.pid, 'SIGTERM'); killed.push(o.pid); } catch { /* already gone */ }
    }
    if (killed.length > 0) deps.log(`stopped ${killed.length} Claude process(es) left running by a previous host: ${killed.join(', ')}`);
    return killed;
  } catch (err) {
    deps.log(`orphan check failed: ${String(err)}`);
    return [];
  }
}
