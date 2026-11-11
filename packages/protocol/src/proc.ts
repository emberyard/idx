/**
 * IDX-158: every CLI IDX starts runs in its own process group, and every group is tracked, so a chat that closes takes
 * its whole tree with it (gemini's relaunched `node` child, Claude's MCP servers and tool shells) and a host that dies
 * hard leaves a record the next host reaps. Node only (host and adapters); never imported by the renderer.
 *
 * - `spawnGroup` = `child_process.spawn` with `detached: true` (setsid: pgid = pid) and a `kill` that signals the group.
 * - When the leader exits, whatever is left in its group is swept (SIGTERM, then SIGKILL after the grace).
 * - `procContext.run({ sessionId }, fn)`: spawns inside `fn` are labelled with the chat they belong to (Diagnostics).
 * - `children` is the live list; the host persists it (`children.json`) and reaps a crashed host's groups at start.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { CHAT_PROCESSES } from './config.js';

/** What a tracked process group is for. `pty` = a terminal tab's shell (node-pty setsid's it; IDX does not spawn it). */
export type ChildKind = 'claude' | 'codex' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh' | 'agy' | 'probe' | 'pty' | 'other';

export interface TrackedChild {
  /** Leader pid; the group id is the same (setsid). */
  pid: number;
  kind: ChildKind;
  /** The chat it runs (absent for probes and terminals). */
  sessionId?: string | undefined;
  /** Terminal id for `pty` entries. */
  terminalId?: string | undefined;
  /** Executable path, used to recognise the group again after a crash (never killed on pid alone). */
  file: string;
  startedAt: number;
}

export interface ProcContext { sessionId?: string | undefined; kind?: ChildKind | undefined }
/** Labels spawns made inside `run()` (async-context, so an SDK that spawns a tick later still gets it). */
export const procContext = new AsyncLocalStorage<ProcContext>();

/** True when a process group still has a member (signal 0 = existence check). */
export function groupAlive(pgid: number): boolean {
  try { process.kill(-pgid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Signals a whole group; falls back to the single pid when the group is gone or not ours. Never throws. */
export function signalGroup(pgid: number, signal: NodeJS.Signals): boolean {
  try { process.kill(-pgid, signal); return true; } catch { /* no group (not detached, or already gone) */ }
  try { process.kill(pgid, signal); return true; } catch { return false; }
}

/**
 * SIGTERM the group, wait up to `graceMs` for it to empty, then SIGKILL what is left. Resolves when the group is gone
 * (or after the final SIGKILL). Never throws.
 */
export async function killGroup(pgid: number, graceMs: number = CHAT_PROCESSES.killGraceMs): Promise<void> {
  if (!groupAlive(pgid)) return;
  signalGroup(pgid, 'SIGTERM');
  const end = Date.now() + graceMs;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, CHAT_PROCESSES.killPollMs));
    if (!groupAlive(pgid)) return;
  }
  signalGroup(pgid, 'SIGKILL');
}

class ChildTracker extends EventEmitter<{ change: [] }> {
  readonly #byPid = new Map<number, TrackedChild>();

  add(c: TrackedChild): void { this.#byPid.set(c.pid, c); this.emit('change'); }
  remove(pid: number): void { if (this.#byPid.delete(pid)) this.emit('change'); }
  list(): TrackedChild[] { return [...this.#byPid.values()]; }
  get(pid: number): TrackedChild | undefined { return this.#byPid.get(pid); }
  forSession(sessionId: string): TrackedChild[] { return this.list().filter((c) => c.sessionId === sessionId); }

  /** Stops every tracked group (host exit / app quit). Resolves once all are gone. */
  async killAll(graceMs: number = CHAT_PROCESSES.killGraceMs): Promise<void> {
    await Promise.all(this.list().map((c) => killGroup(c.pid, graceMs)));
  }

  /** Last resort from a synchronous `exit` handler: SIGKILL every tracked group now. */
  killAllNow(): void { for (const c of this.list()) signalGroup(c.pid, 'SIGKILL'); }
}

/** The host's live list of process groups it started (one per process). */
export const children = new ChildTracker();

/**
 * `spawn` in a new process group, tracked until the group is empty. `kill(sig)` signals the whole group, so the
 * callers' existing SIGTERM → SIGKILL ladders reach grandchildren. stdio defaults to three pipes.
 */
export function spawnGroup(file: string, args: readonly string[], opts: SpawnOptions & { kind?: ChildKind | undefined } = {}): ChildProcess {
  const { kind: kindOpt, ...rest } = opts;
  const child = spawn(file, [...args], { stdio: ['pipe', 'pipe', 'pipe'], ...rest, detached: true });
  const pid = child.pid;
  if (pid === undefined) return child; // spawn failed; the 'error' event reports it
  const ctx = procContext.getStore();
  const kind = kindOpt ?? ctx?.kind ?? 'other';
  children.add({ pid, kind, file, startedAt: Date.now(), ...(ctx?.sessionId ? { sessionId: ctx.sessionId } : {}) });
  const own = child.kill.bind(child);
  child.kill = (signal: NodeJS.Signals | number = 'SIGTERM'): boolean => {
    if (typeof signal === 'string' && signalGroup(pid, signal)) return true;
    return own(signal);
  };
  child.once('exit', () => {
    // The leader is gone; anything still in its group (a relaunched child, an MCP server, a tool shell) goes too.
    void killGroup(pid).finally(() => children.remove(pid));
  });
  return child;
}
