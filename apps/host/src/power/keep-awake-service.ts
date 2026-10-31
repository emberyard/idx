import { KEEP_AWAKE, type KeepAwakeWork } from '@idx/protocol/config';

export interface KeepAwakeDeps {
  /** The saved choice (`keepAwake` host setting); undefined = the default. */
  mode(): KeepAwakeWork['mode'] | undefined;
  /** Chats of any CLI that are Working right now (a chat waiting on the person is not work). */
  chatsWorking(): number;
  /** Background jobs IDX tracks that are running right now. */
  jobsRunning(): number;
  broadcast(event: 'power.keepAwake', payload: KeepAwakeWork): void;
  log(msg: string): void;
  /** Seams for tests. */
  setInterval?: ((fn: () => void, ms: number) => unknown) | undefined;
  clearInterval?: ((t: unknown) => void) | undefined;
}

/**
 * IDX-699: the host DECIDES whether work is running; desktop main only applies the power blocker. This tells main (event
 * `power.keepAwake`) whenever the answer changes, and repeats it every `KEEP_AWAKE.pollMs` while work runs: main treats a silence longer
 * than `KEEP_AWAKE.leaseMs` as a dead host and lets go. The same tick re-counts, which also catches a status that changed without a nudge.
 */
export class KeepAwakeService {
  private last: KeepAwakeWork | null = null;
  private timer: unknown = null;

  constructor(private readonly d: KeepAwakeDeps) {}

  snapshot(): KeepAwakeWork {
    let chats = 0; let jobs = 0;
    try { chats = this.d.chatsWorking(); jobs = this.d.jobsRunning(); } catch (err) { this.d.log(`keep-awake count failed: ${String(err)}`); }
    return { chats, jobs, mode: this.d.mode() ?? KEEP_AWAKE.defaultMode };
  }

  /** Something that may change the answer happened (a status, a job, the setting): tell main when it did. */
  refresh(): void {
    const now = this.snapshot();
    const l = this.last;
    this.last = now;
    if (!l || l.chats !== now.chats || l.jobs !== now.jobs || l.mode !== now.mode) this.d.broadcast('power.keepAwake', now);
  }

  start(): void {
    if (this.timer !== null) return;
    const tick = (): void => {
      const before = this.last;
      this.refresh();
      // Heartbeat: while work runs, repeat the answer even when nothing changed.
      const now = this.last;
      if (before && now && now.chats + now.jobs > 0 && before.chats === now.chats && before.jobs === now.jobs && before.mode === now.mode) this.d.broadcast('power.keepAwake', now);
    };
    this.timer = (this.d.setInterval ?? ((fn: () => void, ms: number) => { const t = setInterval(fn, ms); (t as { unref?: () => void }).unref?.(); return t; }))(tick, KEEP_AWAKE.pollMs);
    this.refresh();
  }

  stop(): void {
    if (this.timer === null) return;
    (this.d.clearInterval ?? ((t: unknown) => clearInterval(t as ReturnType<typeof setInterval>)))(this.timer);
    this.timer = null;
  }
}
