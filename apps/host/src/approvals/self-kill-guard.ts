import { execFileSync } from 'node:child_process';
import { needsProcessList, selfKillHit, shellCommandOf, type ProcRow, type SelfRoots } from '@idx/protocol/self-kill';
import { SELF_KILL } from '@idx/protocol/config-self-kill';

/**
 * IDX-1719: the host's half of "a kill by name that would stop IDX is held in every mode". The rules are pure and live in
 * `@idx/protocol/self-kill`; this reads the live process list at the moment of the decision (never earlier: processes come and go) and
 * answers with the card's words or null. A list that cannot be read, or a check that throws, holds: it must never let a kill run.
 */

/** Reads the process table: pid, parent, name and full command line. Two plain `ps` calls (no shell), joined by pid. null = could not read. */
export function readProcessList(): ProcRow[] | null {
  try {
    const run = (cols: string): string => execFileSync('ps', ['-axww', '-o', cols], { encoding: 'utf8', timeout: SELF_KILL.list.timeoutMs, maxBuffer: SELF_KILL.list.maxBytes, stdio: ['ignore', 'pipe', 'ignore'] });
    return parseProcessList(run('pid=,ppid=,ucomm='), run('pid=,command='));
  } catch { return null; }
}

/** Exported for tests: `ps -o pid=,ppid=,ucomm=` and `ps -o pid=,command=` output joined by pid. Returns null when nothing parsed. */
export function parseProcessList(names: string, commands: string): ProcRow[] | null {
  const cmds = new Map<number, string>();
  for (const line of commands.split('\n')) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (m) cmds.set(Number(m[1]), m[2]!);
  }
  const rows: ProcRow[] = [];
  for (const line of names.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*?)\s*$/.exec(line);
    if (!m) continue;
    const pid = Number(m[1]);
    rows.push({ pid, ppid: Number(m[2]), name: m[3]!, command: cmds.get(pid) ?? m[3]! });
  }
  return rows.length > 0 ? rows : null;
}

export interface SelfKillDeps {
  /** The live process list (null = unreadable). Tests pass a fake one. */
  list?: (() => ProcRow[] | null) | undefined;
  roots?: (() => SelfRoots) | undefined;
  log?: ((message: string) => void) | undefined;
}

export class SelfKillGuard {
  constructor(private readonly d: SelfKillDeps = {}) {}

  /** The words for the held card when this request would stop one of IDX's own processes, else null. Never throws. */
  reason(tool: string, input: unknown): string | null {
    try {
      const command = shellCommandOf(tool, input);
      if (command === null || !needsProcessList(command)) return null;
      const procs = (this.d.list ?? readProcessList)();
      const roots = this.d.roots?.() ?? { pid: process.pid, ppid: process.ppid };
      return selfKillHit(command, procs, roots)?.reason ?? null;
    } catch (err) {
      this.d.log?.(`self-kill check failed: ${String(err)}`);
      return SELF_KILL.copy.unreadable;
    }
  }
}
