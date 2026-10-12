import type { DevServer } from '../../shared/bridge';

/**
 * IDX-65 dev-server detection. A dev server is a TCP port that is LISTENING right now, owned by a process that belongs
 * to the project, and that answers HTTP. Printed text (hook banners, plugin messages, docs links) is never a source:
 * the claude-mem viewer prints "localhost:37701" from a SessionStart hook in every terminal, and that is not the
 * project's server.
 *
 * A listener belongs to a project when its process, or one of its ancestors below the IDX host (a project terminal's
 * shell, a chat's agent), has its working directory inside the project folder. Tool daemons that happen to start in the
 * folder (Claude Code plugin workers live under `~/.claude/`) and IDX's own processes are never a project's server.
 */

export interface Listener { pid: number; port: number }
export interface Proc { ppid: number; command: string }
export interface ProjectRoot { id: string; path: string }
export interface AttributeInput {
  listeners: readonly Listener[];
  procs: ReadonlyMap<number, Proc>;
  cwds: ReadonlyMap<number, string>;
  projects: readonly ProjectRoot[];
  /** Command substrings that mark a tool daemon, never a dev server (config `DEV_SERVER.ignoreCommands`). */
  ignoreCommands: readonly string[];
  /** IDX itself: main, the host, helpers. Their ports are never a project's server; walking ancestors stops there. */
  ownPids: ReadonlySet<number>;
  /** How far up the process tree a project folder still counts (a shell → pnpm → node chain is 3). */
  maxAncestors: number;
}
export interface Candidate { projectId: string; port: number; pid: number; command: string }

/** `lsof -nP -iTCP -sTCP:LISTEN -Fpn`: `p<pid>` then one `n<addr>:<port>` per socket. One entry per pid+port. */
export function parseListeners(out: string): Listener[] {
  const seen = new Set<string>();
  const res: Listener[] = [];
  let pid = 0;
  for (const line of out.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && pid > 0) {
      const m = /:(\d+)$/.exec(line);
      const port = m ? Number(m[1]) : NaN;
      if (!Number.isInteger(port) || port <= 0) continue;
      const key = `${pid}:${port}`;
      if (!seen.has(key)) { seen.add(key); res.push({ pid, port }); }
    }
  }
  return res;
}

/** `ps -A -o pid=,ppid=,command=`. */
export function parseProcs(out: string): Map<number, Proc> {
  const res = new Map<number, Proc>();
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m) res.set(Number(m[1]), { ppid: Number(m[2]), command: m[3]!.trim() });
  }
  return res;
}

/** `lsof -a -d cwd -p <pids> -Fn`: `p<pid>` then `fcwd` then `n<path>`. */
export function parseCwds(out: string): Map<number, string> {
  const res = new Map<number, string>();
  let pid = 0;
  for (const line of out.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && pid > 0) res.set(pid, line.slice(1));
  }
  return res;
}

export const isInside = (path: string, root: string): boolean => {
  const r = root.replace(/\/+$/, '');
  return r !== '' && (path === r || path.startsWith(`${r}/`));
};

/** The chain a project folder may come from: the process itself, then its parents (never past IDX or launchd). */
export function lineage(pid: number, procs: ReadonlyMap<number, Proc>, ownPids: ReadonlySet<number>, max: number): number[] {
  const chain: number[] = [];
  let cur: number | undefined = pid;
  while (cur !== undefined && cur > 1 && !ownPids.has(cur) && chain.length <= max && !chain.includes(cur)) {
    chain.push(cur);
    cur = procs.get(cur)?.ppid;
  }
  return chain;
}

/** Which project each listener belongs to (the deepest project folder wins when projects nest). */
export function attribute(i: AttributeInput): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const roots = [...i.projects].sort((a, b) => b.path.length - a.path.length);
  for (const l of i.listeners) {
    if (i.ownPids.has(l.pid)) continue;
    const command = i.procs.get(l.pid)?.command ?? '';
    if (i.ignoreCommands.some((s) => command.includes(s))) continue;
    let project: ProjectRoot | undefined;
    for (const pid of lineage(l.pid, i.procs, i.ownPids, i.maxAncestors)) {
      const cmd = i.procs.get(pid)?.command ?? '';
      if (pid !== l.pid && i.ignoreCommands.some((s) => cmd.includes(s))) break; // spawned by a tool daemon
      const cwd = i.cwds.get(pid);
      if (cwd === undefined) continue;
      project = roots.find((r) => isInside(cwd, r.path));
      if (project) break;
    }
    if (!project) continue;
    const key = `${project.id}:${l.port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ projectId: project.id, port: l.port, pid: l.pid, command });
  }
  return out.sort((a, b) => a.port - b.port);
}

/** A short process name for the start page ("node", "python3", "bun"). */
export function processLabel(command: string): string {
  const first = command.split(/\s+/)[0] ?? '';
  return first.split('/').pop() || first;
}

export interface ScannerDeps {
  /** Runs a command with a timeout; resolves stdout ('' on any failure: lsof exits 1 when it finds nothing). */
  exec(file: string, args: string[]): Promise<string>;
  /** True when something answers HTTP on the port (any status). */
  probe(port: number): Promise<boolean>;
  projects(): ProjectRoot[];
  ownPids(): Set<number> | Promise<Set<number>>;
  ignoreCommands: readonly string[];
  maxAncestors: number;
  emit(projectId: string, servers: DevServer[]): void;
}

/** One scan: listeners → attributed → HTTP-verified, grouped by project. */
export async function scanDevServers(d: ScannerDeps): Promise<Map<string, DevServer[]>> {
  const projects = d.projects();
  const result = new Map<string, DevServer[]>(projects.map((p) => [p.id, []]));
  if (projects.length === 0) return result;
  const listeners = parseListeners(await d.exec('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']));
  if (listeners.length === 0) return result;
  const procs = parseProcs(await d.exec('ps', ['-A', '-o', 'pid=,ppid=,command=']));
  const own = await d.ownPids();
  const pids = new Set<number>();
  for (const l of listeners) for (const p of lineage(l.pid, procs, own, d.maxAncestors)) pids.add(p);
  const cwds = pids.size ? parseCwds(await d.exec('lsof', ['-a', '-d', 'cwd', '-p', [...pids].join(','), '-Fn'])) : new Map<number, string>();
  const cands = attribute({ listeners, procs, cwds, projects, ignoreCommands: d.ignoreCommands, ownPids: own, maxAncestors: d.maxAncestors });
  const ok = await Promise.all(cands.map((c) => d.probe(c.port)));
  cands.forEach((c, i) => {
    if (!ok[i]) return;
    result.get(c.projectId)?.push({ url: `http://localhost:${c.port}`, port: c.port, pid: c.pid, process: processLabel(c.command) });
  });
  return result;
}

const sameList = (a: DevServer[] | undefined, b: DevServer[]): boolean =>
  !!a && a.length === b.length && a.every((s, i) => s.port === b[i]!.port && s.pid === b[i]!.pid);

/** Polls while any window watches; emits a project's list only when it changed (live start/stop). */
export class DevServerScanner {
  private last = new Map<string, DevServer[]>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(private readonly d: ScannerDeps, private readonly intervalMs: number) {}

  current(projectId: string): DevServer[] { return this.last.get(projectId) ?? []; }

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const next = await scanDevServers(this.d);
      for (const [pid, list] of next) {
        if (!sameList(this.last.get(pid), list)) this.d.emit(pid, list);
      }
      this.last = next;
    } catch {
      // A failed scan keeps the last list; the next tick tries again.
    } finally {
      this.running = false;
    }
  }
}
