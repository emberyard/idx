import { HOST_STALLED_KILL_MS } from '@idx/protocol/config-desktop';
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
  /** IDX-1838: work to finish before the host can be started (its own copy of the app). Undefined = nothing to wait for. Never rejects. */
  prepare?: (() => Promise<void> | undefined) | undefined;
  /** IDX-1838: why this app cannot use a proven host that is already running (another build whose messages differ); null = it can. */
  refusal?: ((lock: HostLock) => string | null) | undefined;
  command(): HostCommand;
  spawn(cmd: HostCommand): ChildLike;
  readLock(): Promise<HostLock | null>;
  /**
   * IDX-1334: the full token this desktop gives every host it spawns (over stdin; never on disk). A lockfile no longer carries it, so a host
   * started by an earlier desktop run cannot be adopted: it is stopped and a new one spawned. An older lockfile that still has a token is used.
   */
  hostToken?: (() => string) | undefined;
  /** Must resolve (null) promptly once `signal` aborts: the child died, stop polling. */
  waitForLock(pid: number | undefined, signal: AbortSignal): Promise<HostLock | null>;
  isPidAlive(pid: number): boolean;
  killPid(pid: number, signal: NodeJS.Signals): void;
  ping(endpoint: HostEndpoint): Promise<boolean>;
  /**
   * IDX-1411: before this desktop's own full token is sent to the port a lockfile names, the listener must prove it is host `pid` on `port`
   * and holds that token (it answers a nonce with an HMAC over nonce, port and pid; nothing secret travels). Absent or false: the host is not
   * adopted (it is stopped and a new one spawned), and a spawned host that cannot prove itself is killed.
   */
  /** IDX-1411: is this pid really an IDX host (its command line names the host entry)? Absent or false: it is never signalled. */
  isHostPid?: ((pid: number) => Promise<boolean>) | undefined;
  proveHost?: ((port: number, pid: number, token: string) => Promise<boolean>) | undefined;
  now(): number;
  log: Log;
  /** IDX-67: the host went down unexpectedly (crash, kill, unresponsive) and a restart is scheduled. */
  onDown?: ((reason: string, pid: number | undefined) => void) | undefined;
  /** IDX-1846: the host missed one watchdog ping (it may only be busy). */
  onMissedPing?: (() => void) | undefined;
  /** IDX-1601: what is known about why the host stopped answering (the host's own stall line, the calls this app waits on); added to the kill log line. Never throws. */
  stallNote?: (() => string) | undefined;
  /** IDX-1861: has the host itself reported a blocked event loop lately? It then gets `stalledKillMs`, not just `pingMaxMisses`. */
  stalled?: (() => boolean) | undefined;
  /**
   * IDX-549: an exit code that restarting cannot fix (the host refused a database that needs the person: exit 78). The
   * supervisor then does NOT restart, and `onFatal` / `fatalNext()` tell the app, which shows the Recovery screen.
   * Restarting after the person acted is `retryNow()`.
   */
  isFatalExit?: ((code: number | null) => boolean) | undefined;
  onFatal?: ((code: number) => void) | undefined;
}

const STRAY_POLL_MS = 100;
/** IDX-1420: pings a proven but busy host gets before it is replaced, and the wait between them. */
const ADOPT_TRIES = 3;
/** ticket 1926: the same for the proof, which a busy host answers on the same loop: enough tries to outlast a stall of a few seconds. */
const PROVE_TRIES = 5;
const ADOPT_RETRY_MS = 500;
const PROVE_POLL_MS = 100;

export interface SupervisorOptions {
  baseMs: number;
  maxMs: number;
  stableResetMs: number;
  pingIntervalMs: number;
  pingMaxMisses: number;
  /** IDX-1861: how long a host that reported a stall may leave pings unanswered before it is killed (default `HOST_STALLED_KILL_MS`). */
  stalledKillMs?: number | undefined;
  stopGraceMs: number;
  /** IDX-49: after the Mac wakes, the watchdog waits this long before pinging again. */
  resumeGraceMs: number;
  /** IDX-49: a watchdog tick this late means the process was suspended: treated as a wake. */
  clockJumpMs: number;
  /** IDX-49: "asleep" yet timers ran on time this long = the 'resume' event was missed: resume anyway. */
  suspendMaxAwakeMs: number;
  /** IDX-1411: how long a freshly spawned host may take to prove itself after it wrote its lockfile (default 10 s, retried every 100 ms). */
  proveDeadlineMs?: number | undefined;
  /** IDX-1890: further lockfile waits for a child that is alive but slow to start (default 0). */
  startExtraWaits?: number | undefined;
}


/**
 * Keeps exactly one host alive. Adopts a running host found via the lockfile, otherwise spawns one
 * (the host picks an ephemeral port and publishes it in host.json; IDX-1334: the token is the one this desktop gave it on stdin). Restarts on exit
 * with exponential backoff and recycles a host that stops answering pings.
 */
export class HostSupervisor {
  private readonly backoff: Backoff;
  private child: ChildLike | null = null;
  private adoptedPid: number | null = null;
  private endpoint: HostEndpoint | undefined;
  private readyAt: number | null = null;
  private misses = 0;
  /** IDX-1861: when the first ping of the current run of misses was sent. */
  private silentSince = 0;
  /** IDX-1861: the "busy, waiting longer" line was written for the current run of misses. */
  private waitingLogged = false;
  private pinging = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  /** IDX-49: the Mac is asleep (powerMonitor 'suspend'): no pings, nothing counts as a miss. */
  private asleep = false;
  /** IDX-49: waiting out the post-wake grace before the watchdog resumes. */
  private graceTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped on suspend/resume: a ping that was in flight across a sleep is ignored, whatever it returns. */
  private pingEpoch = 0;
  private lastTickAt = 0;
  /** IDX-49: runs only while asleep, to recover from a missing 'resume' event. */
  private sleepSentinel: ReturnType<typeof setInterval> | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private stopping = false;
  /** IDX-1838: a start is being prepared, or a running host is being replaced: no second start meanwhile. */
  private starting = false;
  private lockPoll: AbortController | null = null;
  private readonly readyListeners = new Set<(endpoint: HostEndpoint) => void>();
  private readonly fatalWaiters = new Set<(code: number) => void>();
  private resolveFirst: ((endpoint: HostEndpoint) => void) | null = null;
  private readonly firstReady: Promise<HostEndpoint>;

  /** The token this desktop owns (given to a host it spawned on stdin); a lockfile's own `token` is only a fallback when none is wired. */
  private tokenFor(lock: HostLock): string {
    const mine = this.deps.hostToken?.();
    return mine !== undefined && mine !== '' ? mine : (lock.token ?? '');
  }

  private endpointOf(lock: HostLock): HostEndpoint {
    return { port: lock.port, token: this.tokenFor(lock) };
  }

  /**
   * IDX-1411: this desktop's token goes only to a listener that proves it is host `lock.pid` on `lock.port` and holds the token. A token
   * written in the lockfile (an older host) is never trusted: nothing proves who wrote it.
   */
  private async prove(port: number, pid: number): Promise<boolean> {
    const mine = this.deps.hostToken?.();
    if (mine === undefined || mine === '') return true; // nothing to leak: the ping carries no secret of ours
    if (this.deps.proveHost === undefined) return false;
    try { return await this.deps.proveHost(port, pid, mine); } catch { return false; }
  }

  private stalledNow(): boolean {
    try { return this.deps.stalled?.() ?? false; } catch { return false; } // an unreadable log means today's limit
  }

  /** IDX-1334: a live host this desktop cannot talk to (it holds the data folder): SIGTERM, wait out the grace, then SIGKILL. */
  private async stopStray(pid: number, why = "it did not prove it holds this desktop's token"): Promise<void> {
    this.deps.log('info', `host pid=${pid} from an earlier run cannot be adopted (${why}); stopping it`);
    this.deps.killPid(pid, 'SIGTERM');
    for (let waited = 0; this.deps.isPidAlive(pid) && waited < this.opts.stopGraceMs; waited += STRAY_POLL_MS) {
      await new Promise<void>((r) => { setTimeout(r, STRAY_POLL_MS); });
    }
    if (this.deps.isPidAlive(pid)) this.deps.killPid(pid, 'SIGKILL');
  }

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

  /** IDX-549: resolves at the next fatal exit (see `isFatalExit`); never rejects. */
  fatalNext(): Promise<number> {
    return new Promise<number>((resolve) => { this.fatalWaiters.add(resolve); });
  }

  /** Resolves on the first ready host (adopted or spawned). */
  ready(): Promise<HostEndpoint> {
    return this.firstReady;
  }

  /** User asked to retry: skip the pending backoff and spawn now with a fresh backoff. */
  retryNow(): void {
    if (this.stopping || this.starting || this.child || this.adoptedPid !== null) return;
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = null; }
    this.backoff.reset();
    void this.spawnOnce();
  }

  async start(): Promise<HostEndpoint> {
    const lock = await this.deps.readLock();
    const alive = lock !== null && this.deps.isPidAlive(lock.pid);
    let proven = lock !== null && alive && (await this.prove(lock.port, lock.pid));
    let answers = proven && (await this.deps.ping(this.endpointOf(lock!)));
    // IDX-1411: a pid read from host.json is signalled (or waited for) only when it really is an IDX host; anything else makes the lock stale.
    const isHost = lock !== null && alive && !answers && lock.pid !== process.pid && this.deps.isHostPid !== undefined
      ? await this.deps.isHostPid(lock.pid).catch(() => false) : false;
    // IDX-1420 / ticket 1926: an IDX host that did not prove itself or missed a ping may only be busy: replacing it ends its running chats, so
    // ask again a few times, and for as long as the watchdog would wait when the host itself reported a stall.
    const since = this.deps.now();
    for (let i = 1; lock && !answers && (proven || isHost) && this.deps.isPidAlive(lock.pid)
      && (i < (proven ? ADOPT_TRIES : PROVE_TRIES) || (this.stalledNow() && this.deps.now() - since < (this.opts.stalledKillMs ?? HOST_STALLED_KILL_MS))); i++) {
      await new Promise<void>((r) => { setTimeout(r, ADOPT_RETRY_MS); });
      if (!proven) proven = await this.prove(lock.port, lock.pid);
      if (proven) answers = await this.deps.ping(this.endpointOf(lock));
    }
    const refusal = lock && alive && proven && answers ? (this.deps.refusal?.(lock) ?? null) : null;
    if (lock && alive && proven && answers && refusal === null) {
      this.deps.log('info', `adopting running host pid=${lock.pid} port=${lock.port}`);
      this.adoptedPid = lock.pid;
      this.markReady(this.endpointOf(lock));
      return this.endpointOf(lock);
    }
    if (lock && alive && lock.pid !== process.pid) {
      // A host that answered but is refused was not looked at above.
      const host = isHost || (answers && this.deps.isHostPid !== undefined && (await this.deps.isHostPid(lock.pid).catch(() => false)));
      if (host) await this.stopStray(lock.pid, ...(refusal === null ? [] : [`this build cannot use it: ${refusal}`]));
      else this.deps.log('warn', `host.json names pid=${lock.pid}, which is not an IDX host; treating the lockfile as stale and not signalling it`);
    }
    void this.spawnOnce();
    return this.firstReady;
  }

  /** IDX-1838: this app goes, the host stays: nothing is signalled, only the watching ends. The host ends itself when its work is done (orphan-watch.ts). */
  leave(): void {
    this.stopping = true;
    this.stopPing();
    this.clearGrace();
    this.lockPoll?.abort();
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = null; }
    this.deps.log('info', `leaving host pid=${this.currentPid ?? '?'} running`);
  }

  /** IDX-1838: ends an adopted host cleanly and starts this app's own. The old one is gone before the new one starts (never two on one database). */
  async replaceAdopted(why: string): Promise<void> {
    const pid = this.adoptedPid;
    if (pid === null || this.stopping || this.starting) return;
    this.starting = true;
    this.deps.log('info', `replacing host pid=${pid}: ${why}`);
    this.pingEpoch += 1;
    this.misses = 0;
    this.stopPing();
    try {
      this.deps.killPid(pid, 'SIGTERM');
      await this.waitForPid(pid);
    } finally { this.starting = false; }
    this.adoptedPid = null;
    this.readyAt = null;
    this.backoff.reset();
    void this.spawnOnce();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.stopPing();
    this.clearGrace();
    this.lockPoll?.abort();
    if (this.restartTimer) { clearTimeout(this.restartTimer); this.restartTimer = null; }
    if (this.adoptedPid !== null) {
      const pid = this.adoptedPid;
      this.adoptedPid = null;
      try { this.deps.killPid(pid, 'SIGTERM'); } catch { /* already gone */ }
      await this.waitForPid(pid);
    }
    const child = this.child;
    if (!child) return;
    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        resolve();
      };
      timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
        finish();
      }, this.opts.stopGraceMs);
      child.once('exit', finish);
      try { child.kill('SIGTERM'); } catch { finish(); } // ESRCH: the handle is open but the pid is already gone
    });
    this.child = null;
  }

  /** SIGKILL an adopted host that is still alive after `stopGraceMs` (a spawned child gets the same grace). */
  private async waitForPid(pid: number): Promise<void> {
    const deadline = this.opts.stopGraceMs;
    const step = Math.max(1, Math.floor(deadline / 100));
    let waited = 0;
    while (this.alive(pid) && waited < deadline) {
      await new Promise<void>((resolve) => { setTimeout(resolve, step); });
      waited += step;
    }
    if (this.alive(pid)) {
      try { this.deps.killPid(pid, 'SIGKILL'); } catch { /* already gone */ }
    }
  }

  private alive(pid: number): boolean {
    try { return this.deps.isPidAlive(pid); } catch { return false; }
  }

  /**
   * IDX-49: the Mac is going to sleep. The host is suspended with everything else, so its silence means nothing: the
   * watchdog stops, in-flight pings are disregarded and the miss count is cleared. The host itself is left alone.
   */
  suspend(): void {
    if (this.stopping) return;
    if (!this.asleep) this.deps.log('info', 'system suspending; host watchdog paused');
    this.asleep = true;
    this.pingEpoch += 1;
    this.misses = 0;
    this.stopPing();
    this.clearGrace();
    // Failsafe for a 'resume' that never arrives: while really asleep no timer runs, so a tick that arrives late means
    // we woke, and on-time ticks for `suspendMaxAwakeMs` mean we are awake and missed the event. Either → resume().
    let last = this.deps.now();
    let awakeMs = 0;
    this.sleepSentinel = setInterval(() => {
      const now = this.deps.now();
      const late = now - last - this.opts.pingIntervalMs;
      last = now;
      awakeMs = late >= this.opts.clockJumpMs ? Number.POSITIVE_INFINITY : awakeMs + this.opts.pingIntervalMs;
      if (awakeMs >= this.opts.suspendMaxAwakeMs) {
        this.deps.log('info', late >= this.opts.clockJumpMs ? 'woke without a resume event (late tick)' : 'no resume event; assuming awake');
        this.resume();
      }
    }, this.opts.pingIntervalMs);
  }

  /**
   * IDX-49: the Mac woke. The watchdog restarts only after `resumeGraceMs`, from zero misses, so a host (and socket)
   * still waking up is never taken for a hung one. Safe to call without a preceding suspend.
   */
  resume(): void {
    if (this.stopping) return;
    this.deps.log('info', `system resumed; host watchdog resumes in ${this.opts.resumeGraceMs}ms`);
    this.asleep = false;
    this.pingEpoch += 1;
    this.misses = 0;
    this.stopPing();
    this.clearGrace();
    this.graceTimer = setTimeout(() => {
      this.graceTimer = null;
      // only a host that is actually up (spawned or adopted) is watched; a pending restart owns the rest
      // readyAt is null until a restarted child has proven itself: the endpoint until then is the dead host's.
      if (this.readyAt !== null && !this.stopping && !this.asleep && (this.child !== null || this.adoptedPid !== null) && !this.starting && this.restartTimer === null) this.startPing();
    }, this.opts.resumeGraceMs);
  }

  /** Pid of the host being supervised (spawned or adopted); diagnostics only. */
  get currentPid(): number | undefined {
    return this.child?.pid ?? this.adoptedPid ?? undefined;
  }

  /** True while asleep or in the post-wake grace (tests, diagnostics). */
  get watchdogPaused(): boolean {
    return this.asleep || this.graceTimer !== null;
  }

  private clearGrace(): void {
    if (this.graceTimer) clearTimeout(this.graceTimer);
    this.graceTimer = null;
    if (this.sleepSentinel) clearInterval(this.sleepSentinel);
    this.sleepSentinel = null;
  }

  private async spawnOnce(): Promise<void> {
    this.restartTimer = null;
    if (this.stopping || this.starting) return;
    const prepared = this.deps.prepare?.();
    if (prepared !== undefined) {
      this.starting = true;
      try { await prepared; } catch { /* it logs its own failure; the host then starts from the app */ } finally { this.starting = false; }
      if (this.stopping) return;
    }
    const poll = new AbortController();
    this.lockPoll = poll;
    let child: ChildLike;
    try {
      child = this.deps.spawn(this.deps.command());
    } catch (err) {
      this.deps.log('error', `host spawn threw: ${String(err)}`);
      try { this.deps.onDown?.('spawn threw', undefined); } catch { /* observability never breaks the restart */ }
      this.scheduleRestart('spawn threw');
      return;
    }
    this.child = child;
    child.once('exit', (code, signal) => { poll.abort(); this.onExit(child, `exit code=${String(code)} signal=${String(signal)}`, code); });
    child.once('error', (err) => { poll.abort(); this.onExit(child, `spawn error: ${err.message}`); });
    let epoch = this.pingEpoch;
    let lock = await this.deps.waitForLock(child.pid, poll.signal);
    // IDX-49: the start deadline is wall-clock; a sleep (or wake) during it is not a failed start. Wait again.
    while (!lock && this.child === child && !this.stopping && (epoch !== this.pingEpoch || this.asleep)) {
      this.deps.log('info', `host pid=${child.pid ?? '?'} start spanned a sleep; waiting for its lockfile again`);
      epoch = this.pingEpoch;
      lock = await this.deps.waitForLock(child.pid, poll.signal);
    }
    // IDX-1890: alive but slow (a busy Mac). Killing it would only start the same slow start again.
    for (let left = this.opts.startExtraWaits ?? 0; !lock && left > 0 && this.child === child && !this.stopping; left -= 1) {
      this.deps.log('warn', `host pid=${child.pid ?? '?'} is still starting; waiting (${left} more)`);
      lock = await this.deps.waitForLock(child.pid, poll.signal);
    }
    if (this.child !== child || this.stopping) return;
    if (!lock) {
      this.deps.log('error', `host pid=${child.pid ?? '?'} wrote no lockfile in time; killing`);
      child.kill('SIGKILL'); // exit handler schedules the restart
      return;
    }
    // IDX-1411: host.json is a file any process of this user can write. Before the token goes to lock.port, that port must prove it is the
    // child we spawned. Wall-clock deadline (not attempts x timeout); every attempt re-reads host.json and needs it to name the child.
    const deadline = Date.now() + (this.opts.proveDeadlineMs ?? 10_000);
    let proven: HostLock | null = null;
    let known: HostLock = lock;
    while (proven === null && Date.now() < deadline) {
      let fresh: HostLock | null = null;
      try { fresh = await this.deps.readLock(); } catch { fresh = null; }
      if (fresh !== null) known = fresh;
      if (known.pid === (child.pid ?? lock.pid)) {
        const left = deadline - Date.now();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const ok = await Promise.race([
          this.prove(known.port, known.pid),
          new Promise<boolean>((resolve) => { timer = setTimeout(() => { resolve(false); }, Math.max(left, 0)); }),
        ]);
        if (timer !== undefined) clearTimeout(timer);
        if (ok) proven = known;
      }
      if (this.child !== child || this.stopping) return;
      if (proven === null && Date.now() < deadline) await new Promise<void>((r) => { setTimeout(r, Math.min(PROVE_POLL_MS, Math.max(deadline - Date.now(), 0))); });
      if (this.child !== child || this.stopping) return;
    }
    if (proven === null) {
      this.deps.log('error', `host pid=${child.pid ?? '?'} lockfile port ${known.port} did not prove it is the host; killing`);
      child.kill('SIGKILL'); // exit handler schedules the restart
      return;
    }
    this.markReady(this.endpointOf(proven));
  }

  private onExit(child: ChildLike, reason: string, code: number | null = null): void {
    if (this.child !== child) return; // already handled ('error' and 'exit' can both fire)
    this.child = null;
    this.pingEpoch += 1; // a ping already in flight is about the host that just died
    this.misses = 0;
    this.stopPing();
    if (this.stopping) return;
    try { this.deps.onDown?.(reason, child.pid); } catch { /* observability never breaks the restart */ }
    if (code !== null && this.deps.isFatalExit?.(code)) {
      this.deps.log('error', `host stopped and needs the person (${reason}); not restarting`);
      this.readyAt = null;
      try { this.deps.onFatal?.(code); } catch { /* the Recovery screen failing must not loop the host */ }
      const waiters = [...this.fatalWaiters];
      this.fatalWaiters.clear();
      for (const w of waiters) w(code);
      return;
    }
    this.scheduleRestart(reason);
  }

  private scheduleRestart(reason: string): void {
    if (this.readyAt !== null && this.deps.now() - this.readyAt >= this.opts.stableResetMs) this.backoff.reset();
    this.readyAt = null;
    const delay = this.backoff.next();
    this.deps.log('warn', `host down (${reason}); restarting in ${delay}ms`);
    if (this.restartTimer) clearTimeout(this.restartTimer); // never two pending spawns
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
    // Asleep or in the wake grace: the grace timer starts pinging (a host that became ready meanwhile included).
    if (this.asleep || this.graceTimer !== null) return;
    this.lastTickAt = this.deps.now();
    this.pingTimer = setInterval(() => { this.tick(); }, this.opts.pingIntervalMs);
  }

  private tick(): void {
    const now = this.deps.now();
    const late = now - this.lastTickAt - this.opts.pingIntervalMs;
    this.lastTickAt = now;
    if (late >= this.opts.clockJumpMs) {
      // The process was frozen (a sleep powerMonitor did not report): a wake, not a hang.
      this.deps.log('info', `watchdog tick ${late}ms late; treating as a wake`);
      this.resume();
      return;
    }
    void this.pingOnce();
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  /** One ping of `endpoint`; null when the answer proves nothing (the host changed, or the Mac slept or woke meanwhile: IDX-49). */
  private async pingCurrent(endpoint: HostEndpoint): Promise<boolean | null> {
    const epoch = this.pingEpoch;
    this.pinging = true;
    let ok: boolean;
    try {
      ok = await this.deps.ping(endpoint);
    } finally {
      this.pinging = false;
    }
    if (this.endpoint !== endpoint || this.stopping) return null;
    if (epoch !== this.pingEpoch || this.asleep) return null;
    return ok;
  }

  /**
   * Watchdog tick. A hung-but-alive host keeps its pid and port, so only an unanswered ping reveals it:
   * after `pingMaxMisses` consecutive misses (`stalledKillMs` when the host reported a stall) and one last unanswered ping it is
   * SIGKILLed and goes through the normal restart/backoff path.
   */
  private async pingOnce(): Promise<void> {
    const endpoint = this.endpoint;
    if (endpoint === undefined || this.stopping || this.pinging || this.asleep) return; // never stack pings
    // ticket 1926: an adopted host has no exit event: a dead pid is the exit, seen at once and not after several missed pings.
    if (this.child === null && this.adoptedPid !== null && this.gone(this.adoptedPid)) {
      this.replaceDead('adopted host is gone');
      return;
    }
    const sentAt = this.deps.now();
    const ok = await this.pingCurrent(endpoint);
    if (ok === null) return;
    if (ok) { this.misses = 0; return; }
    if (this.misses === 0) { this.silentSince = sentAt; this.waitingLogged = false; }
    this.misses += 1;
    this.deps.log('warn', `host missed ping ${this.misses}/${this.opts.pingMaxMisses}`);
    try { this.deps.onMissedPing?.(); } catch { /* observability never breaks the watchdog */ }
    if (this.misses < this.opts.pingMaxMisses) return;
    // IDX-1861: a host that said it is blocked is busy, not gone: it gets much longer.
    const longLimit = this.opts.stalledKillMs ?? HOST_STALLED_KILL_MS;
    if (this.stalledNow() && this.deps.now() - this.silentSince < longLimit) {
      if (!this.waitingLogged) this.deps.log('warn', `host reported a stall; waiting up to ${longLimit}ms before a restart`);
      this.waitingLogged = true;
      return;
    }
    const last = await this.pingCurrent(endpoint);
    if (last === null) return;
    if (last) {
      this.deps.log('info', `host answered the last ping after ${this.misses} missed; not restarting it`);
      this.misses = 0;
      return;
    }
    let note = '';
    try { note = this.deps.stallNote?.() ?? ''; } catch { /* a note never stops the restart */ }
    this.deps.log('error', `host unresponsive after ${this.misses} pings; kill -9 and restart${note ? ` (${note})` : ''}`);
    this.killHung();
  }

  private killHung(): void {
    this.stopPing();
    this.misses = 0;
    if (this.child) { this.child.kill('SIGKILL'); return; } // onExit → scheduleRestart
    if (this.adoptedPid !== null) this.deps.killPid(this.adoptedPid, 'SIGKILL');
    this.replaceDead('unresponsive adopted host');
  }

  /** ticket 2023: the person asked, from a window that gets no answer. Only a host that also fails a ping from here is killed; the usual restart follows. */
  async restartSilent(): Promise<boolean> {
    const endpoint = this.endpoint;
    if (endpoint === undefined || this.stopping || this.asleep) return false;
    if ((await this.pingCurrent(endpoint)) !== false) return false;
    this.deps.log('warn', 'host unresponsive; restart asked for by the person');
    this.killHung();
    return true;
  }

  /** True only when the pid is known to be dead; a probe that fails says nothing. */
  private gone(pid: number): boolean {
    try { return !this.deps.isPidAlive(pid); } catch { return false; }
  }

  private replaceDead(why: string): void {
    const adopted = this.adoptedPid ?? undefined;
    this.adoptedPid = null;
    this.stopPing();
    this.misses = 0;
    this.pingEpoch += 1;
    try { this.deps.onDown?.(why, adopted); } catch { /* observability never breaks the restart */ }
    this.scheduleRestart(why);
  }

}
