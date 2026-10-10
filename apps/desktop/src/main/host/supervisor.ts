import type { Log } from '../log';
import type { HostCommand } from '../paths';
import { Backoff } from './backoff';
import type { HostLock } from './lockfile';

/** Where the host listens and the bearer token it requires. Never log the token. */
export interface HostEndpoint {
  port: number;
  token: string;
}

export interface ChildLike {
  readonly pid?: number | undefined;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: 'exit', cb: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  /** Spawn failure (ENOENT, EACCES…). Node may emit this without a following 'exit'. */
  once(event: 'error', cb: (err: Error) => void): unknown;
}

export interface SupervisorDeps {
  command(): HostCommand;
  spawn(cmd: HostCommand): ChildLike;
  readLock(): Promise<HostLock | null>;
  /** Must resolve (null) promptly once `signal` aborts: the child died, stop polling. */
  waitForLock(pid: number | undefined, signal: AbortSignal): Promise<HostLock | null>;
  isPidAlive(pid: number): boolean;
  killPid(pid: number, signal: NodeJS.Signals): void;
  ping(endpoint: HostEndpoint): Promise<boolean>;
  now(): number;
  log: Log;
}

export interface SupervisorOptions {
  baseMs: number;
  maxMs: number;
  stableResetMs: number;
  pingIntervalMs: number;
  pingMaxMisses: number;
  stopGraceMs: number;
}

const endpointOf = (lock: HostLock): HostEndpoint => ({ port: lock.port, token: lock.token });

/**
 * Keeps exactly one host alive. Adopts a running host found via the lockfile, otherwise spawns one
 * (the host picks an ephemeral port and publishes it, with its token, in host.json). Restarts on exit
 * with exponential backoff and recycles a host that stops answering pings.
 */
export class HostSupervisor {
  private readonly backoff: Backoff;
  private child: ChildLike | null = null;
  private adoptedPid: number | null = null;
  private endpoint: HostEndpoint | undefined;
  private readyAt: number | null = null;
  private misses = 0;
  private pinging = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private stopping = false;
  private lockPoll: AbortController | null = null;
  private readonly readyListeners = new Set<(endpoint: HostEndpoint) => void>();
  private resolveFirst: ((endpoint: HostEndpoint) => void) | null = null;
  private readonly firstReady: Promise<HostEndpoint>;

  constructor(private readonly deps: SupervisorDeps, private readonly opts: SupervisorOptions) {
    this.backoff = new Backoff(opts.baseMs, opts.maxMs);
    this.firstReady = new Promise<HostEndpoint>((resolve) => { this.resolveFirst = resolve; });
  }

  /** Last known endpoint (kept during a restart until the new host is ready). */
  get currentEndpoint(): HostEndpoint | undefined {
    return this.endpoint ? { ...this.endpoint } : undefined;
  }

  onReady(cb: (endpoint: HostEndpoint) => void): () => void {
    this.readyListeners.add(cb);
    return () => { this.readyListeners.delete(cb); };
  }

  /** Resolves on the first ready host (adopted or spawned). */
  ready(): Promise<HostEndpoint> {
    return this.firstReady;
  }

  /** User asked to retry: skip the pending backoff and spawn now with a fresh backoff. */
  retryNow(): void {
    if (this.stopping || this.child || this.adoptedPid !== null) return;
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = null; }
    this.backoff.reset();
    void this.spawnOnce();
  }

  async start(): Promise<HostEndpoint> {
    const lock = await this.deps.readLock();
    if (lock && this.deps.isPidAlive(lock.pid) && (await this.deps.ping(endpointOf(lock)))) {
      this.deps.log('info', `adopting running host pid=${lock.pid} port=${lock.port}`);
      this.adoptedPid = lock.pid;
      this.markReady(endpointOf(lock));
      return endpointOf(lock);
    }
    void this.spawnOnce();
    return this.firstReady;
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.stopPing();
    this.lockPoll?.abort();
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = null; }
    if (this.adoptedPid !== null) { this.deps.killPid(this.adoptedPid, 'SIGTERM'); this.adoptedPid = null; }
    const child = this.child;
    if (!child) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, this.opts.stopGraceMs);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      child.kill('SIGTERM');
    });
    this.child = null;
  }

  private async spawnOnce(): Promise<void> {
    this.restartTimer = null;
    if (this.stopping) return;
    const poll = new AbortController();
    this.lockPoll = poll;
    let child: ChildLike;
    try {
      child = this.deps.spawn(this.deps.command());
    } catch (err) {
      this.deps.log('error', `host spawn threw: ${String(err)}`);
      this.scheduleRestart('spawn threw');
      return;
    }
    this.child = child;
    child.once('exit', (code, signal) => { poll.abort(); this.onExit(child, `exit code=${String(code)} signal=${String(signal)}`); });
    child.once('error', (err) => { poll.abort(); this.onExit(child, `spawn error: ${err.message}`); });
    const lock = await this.deps.waitForLock(child.pid, poll.signal);
    if (this.child !== child || this.stopping) return;
    if (!lock) {
      this.deps.log('error', `host pid=${child.pid ?? '?'} wrote no lockfile in time; killing`);
      child.kill('SIGKILL'); // exit handler schedules the restart
      return;
    }
    this.markReady(endpointOf(lock));
  }

  private onExit(child: ChildLike, reason: string): void {
    if (this.child !== child) return; // already handled ('error' and 'exit' can both fire)
    this.child = null;
    this.stopPing();
    if (this.stopping) return;
    this.scheduleRestart(reason);
  }

  private scheduleRestart(reason: string): void {
    if (this.readyAt !== null && this.deps.now() - this.readyAt >= this.opts.stableResetMs) this.backoff.reset();
    this.readyAt = null;
    const delay = this.backoff.next();
    this.deps.log('warn', `host down (${reason}); restarting in ${delay}ms`);
    this.restartTimer = setTimeout(() => { void this.spawnOnce(); }, delay);
  }

  private markReady(endpoint: HostEndpoint): void {
    this.endpoint = endpoint;
    this.readyAt = this.deps.now();
    this.misses = 0;
    this.startPing();
    this.resolveFirst?.({ ...endpoint });
    this.resolveFirst = null;
    for (const cb of this.readyListeners) cb({ ...endpoint });
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => { void this.pingOnce(); }, this.opts.pingIntervalMs);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  /**
   * Watchdog tick. A hung-but-alive host keeps its pid and port, so only an unanswered ping reveals it:
   * after `pingMaxMisses` consecutive misses it is SIGKILLed and goes through the normal restart/backoff path.
   */
  private async pingOnce(): Promise<void> {
    const endpoint = this.endpoint;
    if (endpoint === undefined || this.stopping || this.pinging) return; // never stack pings
    this.pinging = true;
    let ok: boolean;
    try {
      ok = await this.deps.ping(endpoint);
    } finally {
      this.pinging = false;
    }
    if (this.endpoint !== endpoint || this.stopping) return; // host changed while we waited
    if (ok) { this.misses = 0; return; }
    this.misses += 1;
    this.deps.log('warn', `host missed ping ${this.misses}/${this.opts.pingMaxMisses}`);
    if (this.misses < this.opts.pingMaxMisses) return;
    this.deps.log('error', `host unresponsive after ${this.misses} pings; kill -9 and restart`);
    this.stopPing();
    this.misses = 0;
    if (this.child) { this.child.kill('SIGKILL'); return; } // onExit → scheduleRestart
    if (this.adoptedPid !== null) { this.deps.killPid(this.adoptedPid, 'SIGKILL'); this.adoptedPid = null; }
    this.scheduleRestart('unresponsive adopted host');
  }

}
