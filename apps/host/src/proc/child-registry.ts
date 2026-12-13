import { execFile } from 'node:child_process';
import { readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { CHAT_PROCESSES } from '@idx/protocol/config';
import { children, killGroup, type TrackedChild } from '@idx/protocol/proc';
import type { PtyLike, SpawnFn } from '@idx/salvage-pty';

/**
 * IDX-158: the host's record of the process groups it started, so a host that dies hard (SIGKILL, crash, power-off of
 * the app) leaves nothing running for good: the next host reads the record and stops what is still there.
 * Only groups IDX started are ever touched: a group is killed when its leader still runs the recorded executable (or
 * node-pty's spawn-helper for a terminal), or when the leader is gone and only its group remains (a pid is never
 * reused while its process group exists). A reused pid running anything else is left alone.
 */
export interface ChildrenFile { hostPid: number; writtenAt: number; children: TrackedChild[]; /** IDX-1702: real path of the data folder that wrote it (absent in older files). */ dataDir?: string }

/** IDX-1702: is a process with this pid running? (EPERM = it runs, as another user.) */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
}

const realDir = (p: string): string => { try { return realpathSync(p); } catch { return resolve(p); } };

/** One `ps -axo pid=,pgid=,rss=,command=` row. */
export interface PsRow { pid: number; pgid: number; rssKb: number; command: string }

export function parsePsRows(out: string): PsRow[] {
  const rows: PsRow[] = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), pgid: Number(m[2]), rssKb: Number(m[3]), command: m[4] ?? '' });
  }
  return rows;
}

export const readPs = (): Promise<PsRow[]> => new Promise((resolve) => {
  execFile('ps', ['-axo', 'pid=,pgid=,rss=,command='], { maxBuffer: CHAT_PROCESSES.psMaxBytes }, (err, stdout) => resolve(err ? [] : parsePsRows(stdout)));
});

const PTY_HELPER = 'spawn-helper';

/** Signal 0. EPERM (and anything other than ESRCH) still counts as alive; only a missing leader is dead. */
function leaderAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code !== 'ESRCH'; }
}

/** `file` is one whole argv token, bounded by the start, a space, or the end. A longer path (`/usr/bin/nodejs`, `/bin/shared`) is not a match. */
function hasWholeArg(command: string, file: string): boolean {
  if (!file) return false;
  let from = 0;
  while (from <= command.length) {
    const at = command.indexOf(file, from);
    if (at < 0) return false;
    const before = at === 0 || command[at - 1] === ' ';
    const after = at + file.length;
    if (before && (after === command.length || command[after] === ' ')) return true;
    from = at + 1;
  }
  return false;
}

/** Does this row still run what IDX started for `c`? (executable path or name; a terminal's spawn-helper too). */
export function runsRecorded(row: PsRow, c: Pick<TrackedChild, 'file' | 'kind'>): boolean {
  if (c.file && hasWholeArg(row.command, c.file)) return true;
  const name = basename(c.file);
  const first = row.command.split(' ')[0] ?? '';
  if (name && (basename(first) === name || row.command.includes(`/${name} `) || row.command.endsWith(`/${name}`))) return true;
  return c.kind === 'pty' && row.command.includes(PTY_HELPER);
}

/** The recorded groups that still have a member running what was recorded (pid reuse never matches). */
export function leftoverGroups(file: ChildrenFile, rows: readonly PsRow[], selfPid: number): TrackedChild[] {
  if (file.hostPid === selfPid) return [];
  return file.children.filter((c) => {
    if (c.pid === selfPid || c.pid <= 1) return false;
    const members = rows.filter((r) => r.pgid === c.pid && r.pid !== selfPid);
    if (members.length === 0) return false;
    const leader = members.find((r) => r.pid === c.pid);
    // Leader gone but its group lives on (a CLI's MCP server, gemini's relaunched child): a pid is never reused while a
    // process group with that id exists, so this can only be the group IDX started.
    if (!leader) return true;
    return runsRecorded(leader, c);
  });
}

export interface ChildRegistryDeps {
  path: string;
  /** IDX-1702: this host's data folder; written into the record, and a record from another folder is never reaped. */
  dataDir?: string;
  alive?: (pid: number) => boolean;
  log: (msg: string) => void;
  ps?: () => Promise<PsRow[]>;
  kill?: (pgid: number) => Promise<void>;
}

/** Keeps `children.json` in step with the live tracker (written on every change; small and rare). */
export class ChildRegistry {
  #off: (() => void) | null = null;
  constructor(private readonly d: ChildRegistryDeps) {}

  /** Host start: stops a previous host's leftovers, then records this host's children from now on. */
  async start(): Promise<number[]> {
    const reaped = await this.reapPrevious();
    this.write();
    const on = (): void => { this.write(); };
    children.on('change', on);
    this.#off = () => { children.off('change', on); };
    return reaped;
  }

  /** Reads the previous record; kills its groups that still run what IDX started. Returns their pgids. */
  async reapPrevious(): Promise<number[]> {
    let file: ChildrenFile;
    try { file = JSON.parse(readFileSync(this.d.path, 'utf8')) as ChildrenFile; } catch { return []; }
    if (!Array.isArray(file.children) || file.children.length === 0) return [];
    // IDX-1702: a data folder copied elsewhere carries the old record; its groups belong to the folder they came from.
    const mine = realDir(this.d.dataDir ?? dirname(this.d.path));
    if (file.dataDir && file.dataDir !== mine) {
      this.d.log(`ignored children.json from another data folder (${file.dataDir}); its process groups are not ours`);
      return [];
    }
    // IDX-1702: a previous host that is still running owns its groups (e.g. a second host on a copy of the folder).
    if (file.hostPid !== process.pid && (this.d.alive ?? pidAlive)(file.hostPid)) {
      this.d.log(`left process groups alone: the host that recorded them (pid ${file.hostPid}) is still running`);
      return [];
    }
    // Called under the host lock: no other host of this data dir runs, so whatever is recorded and still there is a leftover.
    const rows = await (this.d.ps ?? readPs)();
    const left = leftoverGroups(file, rows, process.pid);
    await Promise.all(left.map((c) => (this.d.kill ?? ((g: number) => killGroup(g)))(c.pid)));
    if (left.length > 0) this.d.log(`stopped ${left.length} process group(s) a previous host left running: ${left.map((c) => `${c.kind}:${c.pid}`).join(', ')}`);
    return left.map((c) => c.pid);
  }

  write(): void {
    const body: ChildrenFile = { hostPid: process.pid, writtenAt: Date.now(), children: children.list(), dataDir: realDir(this.d.dataDir ?? dirname(this.d.path)) };
    try {
      const tmp = `${this.d.path}.tmp`;
      writeFileSync(tmp, JSON.stringify(body));
      renameSync(tmp, this.d.path);
    } catch (err) {
      this.d.log(`could not write ${this.d.path}: ${String(err)}`);
    }
  }

  /** Clean exit: nothing left to reap. */
  stop(): void {
    this.#off?.();
    this.#off = null;
    if (children.list().length === 0) { try { rmSync(this.d.path, { force: true }); } catch { /* best effort */ } } else this.write();
  }
}

/**
 * IDX-158: terminal shells are tracked too (node-pty setsid's each one: pgid = pid). A tab's `kill` (SIGHUP) is followed
 * by a SIGKILL of the group when it is still there after the grace, which also ends a spawn-helper stuck before its exec
 * (macOS: opening the pty slave blocks once the master is closed, and no SIGHUP ever reaches a process without a
 * controlling terminal; those helpers lived on with ppid 1).
 */
export function trackedPtySpawn(inner: SpawnFn, graceMs: number = CHAT_PROCESSES.killGraceMs): SpawnFn {
  return (req) => {
    const pty = inner(req);
    const pid = pty.pid;
    if (!Number.isInteger(pid) || pid <= 0) return pty;
    children.add({ pid, kind: 'pty', file: req.file, startedAt: Date.now(), ...(req.env.IDX_TERMINAL_ID ? { terminalId: req.env.IDX_TERMINAL_ID } : {}) });
    let exited = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const markExited = (): void => {
      exited = true;
      if (killTimer) clearTimeout(killTimer);
      killTimer = undefined;
      // The shell is gone; a job it left in its session group goes too only if it still runs as the recorded shell.
      children.remove(pid);
    };
    pty.onExit(() => { markExited(); });
    // Exit can win before this listener exists (a pty does not replay it). A dead leader must not stay registered.
    if (!leaderAlive(pid)) markExited();
    const out: PtyLike = {
      get pid() { return pty.pid; },
      write: (d) => pty.write(d),
      resize: (c, r) => pty.resize(c, r),
      onData: (cb) => pty.onData(cb),
      onExit: (cb) => pty.onExit(cb),
      kill: (s) => {
        try { pty.kill(s); } catch { /* already dead: still arm the grace kill below */ }
        // A kill that already reaped the shell must not leave the grace timer behind. A second kill replaces the first.
        if (exited) return;
        if (killTimer) clearTimeout(killTimer);
        killTimer = setTimeout(() => {
          if (exited) return;
          try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
          children.remove(pid);
        }, graceMs);
        killTimer.unref?.();
      },
    };
    return out;
  };
}
