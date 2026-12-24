import { DEV_SERVER } from '@idx/protocol/config-desktop';
import type { DevServer, StopDevServerResult } from '../../shared/bridge';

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
    if (isInspectorPort(command, l.port)) continue; // `node --inspect`: a debugger endpoint, not a web app
    let project: ProjectRoot | undefined;
    let fromDaemon = false;
    for (const pid of lineage(l.pid, i.procs, i.ownPids, i.maxAncestors)) {
      const cwd = i.cwds.get(pid);
      const hit = cwd === undefined ? undefined : roots.find((r) => isInside(cwd, r.path));
      // A tool daemon (pattern in its command line, not merely in the project's own folder name) never counts.
      const cmd = i.procs.get(pid)?.command ?? '';
      const bare = roots.reduce((c, r) => c.split(r.path).join(''), cmd);
      if (i.ignoreCommands.some((s) => bare.includes(s))) { fromDaemon = true; break; }
      if (hit) { project = hit; break; }
    }
    if (!project || fromDaemon) continue;
    const key = `${project.id}:${l.port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ projectId: project.id, port: l.port, pid: l.pid, command });
  }
  return out.sort((a, b) => a.port - b.port);
}

/** `node --inspect[=host:]port` (default 9229) listens for a debugger; that port is never a dev server. */
export function isInspectorPort(command: string, port: number): boolean {
  const m = /--inspect(?:-brk|-wait)?(?:=(?:[^\s:]*:)?(\d+))?(?=\s|$)/.exec(command);
  if (!m) return false;
  return port === (m[1] ? Number(m[1]) : DEV_SERVER.inspectorDefaultPort);
}

/** A short process name for the start page ("node", "python3", "bun"). */
export function processLabel(command: string): string {
  const first = command.split(/\s+/)[0] ?? '';
  return first.split('/').pop() || first;
}

/** IDX-735: the chat that started a process: the first ancestor (or itself) that is a live chat's process-group leader. */
export function chatOf(pid: number, procs: ReadonlyMap<number, Proc>, ownPids: ReadonlySet<number>, chatPids: ReadonlyMap<number, string>, max: number): string | undefined {
  const seen = new Set<number>();
  let cur: number | undefined = pid;
  for (let n = 0; cur !== undefined && cur > 1 && n < max && !seen.has(cur); n++) {
    const hit = chatPids.get(cur);
    if (hit !== undefined) return hit;
    if (ownPids.has(cur)) return undefined; // IDX itself: nothing above it is a chat
    seen.add(cur);
    cur = procs.get(cur)?.ppid;
  }
  return undefined;
}

export interface ScannerDeps {
  /** Runs a command with a timeout; resolves stdout ('' on any failure: lsof exits 1 when it finds nothing). */
  exec(file: string, args: string[]): Promise<string>;
  /** The scheme a port answers HTTP on ('http' / 'https'), or null when it does not speak HTTP. */
  probe(port: number): Promise<'http' | 'https' | null>;
  projects(): ProjectRoot[];
  ownPids(): Set<number> | Promise<Set<number>>;
  ignoreCommands: readonly string[];
  maxAncestors: number;
  emit(projectId: string, servers: DevServer[]): void;
  /**
   * IDX-735: the live chats' process-group leaders (pid → chat id), from the host; null when the host cannot say right
   * now (a server's "left running" flag then stays as it was). Absent in tests that do not model chats.
   */
  chatPids?(): Promise<ReadonlyMap<number, string> | null>;
  /** IDX-735 Stop: how far up the tree a chat is looked for. */
  chatChainMax?: number;
}

/** One scan: listeners → attributed → HTTP-verified, grouped by project. */
export async function scanDevServers(d: ScannerDeps, known: ReadonlyMap<string, DevServer> = new Map(), chatPids: ReadonlyMap<number, string> | null = null, misses?: ProbeMisses, now = Date.now()): Promise<Map<string, DevServer[]>> {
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
  // A server verified before and still listening (same pid) is not probed again: a slow server never flaps.
  const keyOf = (c: Candidate) => `${c.projectId}:${c.port}:${c.pid}`;
  const scheme = await Promise.all(cands.map(async (c) => {
    const key = keyOf(c);
    const k = known.get(key);
    if (k) return k.url.startsWith('https:') ? 'https' : 'http';
    // A listener that did not answer HTTP (a database, say) is asked again later and later, never on every scan.
    const miss = misses?.get(key);
    if (miss && now < miss.until) return null;
    const got = await d.probe(c.port);
    if (got) misses?.delete(key);
    else misses?.set(key, { tries: (miss?.tries ?? 0) + 1, until: now + Math.min(DEV_SERVER.probeRetryMs * 2 ** (miss?.tries ?? 0), DEV_SERVER.probeRetryMaxMs) });
    return got;
  }));
  if (misses) { const live = new Set(cands.map(keyOf)); for (const key of [...misses.keys()]) if (!live.has(key)) misses.delete(key); }
  cands.forEach((c, i) => {
    const s = scheme[i];
    if (!s) return;
    const chatId = chatPids ? chatOf(c.pid, procs, own, chatPids, d.chatChainMax ?? DEV_SERVER.chatChainMax) : undefined;
    result.get(c.projectId)?.push({ url: `${s}://localhost:${c.port}`, port: c.port, pid: c.pid, process: processLabel(c.command), ...(chatId ? { chatId } : {}) });
  });
  return result;
}

const sameList = (a: DevServer[] | undefined, b: DevServer[]): boolean =>
  !!a && a.length === b.length && a.every((s, i) => s.port === b[i]!.port && s.pid === b[i]!.pid && s.chatId === b[i]!.chatId && s.leaked === b[i]!.leaked);

/** Listeners that did not answer HTTP, and when to ask them again (key: project, port, pid). */
export type ProbeMisses = Map<string, { tries: number; until: number }>;

/**
 * Scans often only while a window is showing the list (`watch`), and seldom otherwise (enough to learn which chat
 * started a server while that chat is still alive). Emits a project's list only when it changed (live start/stop).
 */
export class DevServerScanner {
  private last = new Map<string, DevServer[]>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  /** A tick asked for while one was running (after a Stop), run once that one finishes. The schedule never sets it. */
  private again = false;
  /** stop() during a scan: do not start the follow-up tick. */
  private closed = false;
  /** IDX-735: the chat that started a server (by pid), remembered after the chat's process is gone, so the server can be flagged. */
  private origin = new Map<number, string>();
  private liveChats = new Set<string>();
  private misses: ProbeMisses = new Map();
  private scannedAt = 0;

  constructor(private readonly d: ScannerDeps, private readonly intervalMs: number, private readonly idleMs = intervalMs) {}

  current(projectId: string): DevServer[] { return this.last.get(projectId) ?? []; }

  /** A window is showing this project's list (it asks again while it does): scan now if the last one is old. */
  watch(projectId: string): DevServer[] {
    // A little under the interval, so the window's own timer jitter never skips a turn.
    if (!this.running && Date.now() - this.scannedAt >= this.intervalMs * 0.8) void this.tick();
    return this.current(projectId);
  }

  /** IDX-735: Stop on a listed server; the list is refreshed right after so the row goes away at once. */
  async stopServer(projectId: string, pid: number, deps: StopDeps): Promise<StopDevServerResult> {
    const res = await stopDevServer(deps, this.current(projectId), pid);
    if (res.ok) void this.tick();
    return res;
  }

  start(): void {
    this.closed = false;
    if (this.timer) return;
    void this.tick();
    // A scan still running when the next is due is simply that one: never queue another behind it.
    this.timer = setInterval(() => { if (!this.running) void this.tick(); }, this.idleMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(): Promise<void> {
    if (this.closed) return;
    if (this.running) { this.again = true; return; }
    this.running = true;
    this.scannedAt = Date.now();
    try {
      const known = new Map<string, DevServer>();
      for (const [pid, list] of this.last) for (const s of list) known.set(`${pid}:${s.port}:${s.pid}`, s);
      // Asking the host runs `ps` there, so not with no project open.
      const chatPids = this.d.chatPids && this.d.projects().length > 0 ? await this.d.chatPids().catch(() => null) : null;
      const next = await scanDevServers(this.d, known, chatPids, this.misses);
      if (chatPids) this.liveChats = new Set(chatPids.values());
      const still = new Set<number>();
      for (const [projectId, list] of next) {
        list.forEach((srv, i) => {
          still.add(srv.pid);
          if (srv.chatId) this.origin.set(srv.pid, srv.chatId);
          const chatId = srv.chatId ?? this.origin.get(srv.pid);
          // Left running = a chat started it and that chat's process is gone. Only judged while the host answers.
          const before = this.last.get(projectId)?.find((x) => x.pid === srv.pid)?.leaked === true;
          const leaked = chatId !== undefined && (chatPids ? !this.liveChats.has(chatId) : before);
          list[i] = { ...srv, ...(chatId ? { chatId } : {}), ...(leaked ? { leaked: true } : {}) };
        });
      }
      for (const pid of [...this.origin.keys()]) if (!still.has(pid)) this.origin.delete(pid);
      for (const [pid, list] of next) {
        if (!sameList(this.last.get(pid), list)) this.d.emit(pid, list);
      }
      this.last = next;
    } catch {
      // A failed scan keeps the last list; the next tick tries again.
    } finally {
      this.running = false;
      if (this.again && !this.closed) {
        this.again = false;
        await this.tick();
      }
    }
  }
}

export interface StopDeps {
  exec(file: string, args: string[]): Promise<string>;
  /** One signal to one exact pid; false when that pid is gone. Never a name, never a group. */
  signal(pid: number, sig: 'SIGTERM' | 'SIGKILL'): boolean;
  ownPids(): Set<number> | Promise<Set<number>>;
  sleep(ms: number): Promise<void>;
  graceMs: number;
  pollMs: number;
}

/** pid plus every descendant of it (children before parents, so a parent never respawns what was just stopped). */
export function processTree(root: number, procs: ReadonlyMap<number, Proc>): number[] {
  const kids = new Map<number, number[]>();
  for (const [pid, p] of procs) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), pid]);
  const out: number[] = [];
  const seen = new Set<number>();
  const walk = (pid: number): void => {
    if (seen.has(pid)) return;
    seen.add(pid);
    for (const k of kids.get(pid) ?? []) walk(k);
    out.push(pid);
  };
  walk(root);
  return out;
}

/**
 * IDX-735 Stop: ends ONE listed dev server and the processes under it, by pid. The pid must be the one the scan
 * listed for that project, and IDX's own processes are never touched. SIGTERM first; what is still running after the
 * grace gets SIGKILL, but only when the pid still runs the same command (a reused pid is left alone).
 */
export async function stopDevServer(d: StopDeps, listed: readonly DevServer[], pid: number): Promise<StopDevServerResult> {
  if (!Number.isInteger(pid) || pid <= 1 || !listed.some((s) => s.pid === pid)) return { ok: false, reason: 'not-listed' };
  const own = await d.ownPids();
  const procs = parseProcs(await d.exec('ps', ['-A', '-o', 'pid=,ppid=,command=']));
  if (!procs.has(pid)) return { ok: true, stopped: 0, forced: 0 }; // already gone
  const tree = processTree(pid, procs).filter((p) => p > 1 && !own.has(p));
  if (!tree.includes(pid)) return { ok: false, reason: 'own-process' };
  const command = new Map(tree.map((p) => [p, procs.get(p)!.command]));
  let stopped = 0;
  for (const p of tree) if (d.signal(p, 'SIGTERM')) stopped++;
  const alive = async (): Promise<number[]> => {
    const now = parseProcs(await d.exec('ps', ['-A', '-o', 'pid=,ppid=,command=']));
    return tree.filter((p) => now.get(p)?.command === command.get(p));
  };
  let left = tree;
  for (let waited = 0; waited < d.graceMs; waited += d.pollMs) {
    left = await alive();
    if (left.length === 0) return { ok: true, stopped, forced: 0 };
    await d.sleep(d.pollMs);
  }
  left = await alive();
  let forced = 0;
  for (const p of left) if (d.signal(p, 'SIGKILL')) forced++;
  if (forced > 0) await d.sleep(d.pollMs);
  const rest = await alive();
  return rest.length === 0 ? { ok: true, stopped, forced } : { ok: false, reason: 'still-running' };
}
