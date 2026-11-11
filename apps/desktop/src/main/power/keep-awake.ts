import { KEEP_AWAKE, type KeepAwakeNote, type KeepAwakeWork } from '@idx/protocol/config';
import type { Log } from '../log';

/** The slice of Electron's powerSaveBlocker this needs. */
export interface BlockerLike {
  start(type: typeof KEEP_AWAKE.blockerType): number;
  stop(id: number): boolean;
  isStarted(id: number): boolean;
}

export interface KeepAwakeDeps {
  blocker: BlockerLike;
  /** powerMonitor.isOnBatteryPower(). */
  onBattery(): boolean;
  /** The windows' quiet indicator. Called when the note changes, and on every host message while holding (a window opened later hears it). */
  notify(note: KeepAwakeNote): void;
  log: Log;
  setTimeout?: ((fn: () => void, ms: number) => unknown) | undefined;
  clearTimeout?: ((t: unknown) => void) | undefined;
}

export interface KeepAwakeSnapshot { holding: boolean; blockerId: number | null; mode: KeepAwakeWork['mode']; chats: number; jobs: number; onBattery: boolean; starts: number; stops: number; useAnywhere: boolean }

/**
 * IDX-699: applies the host's answer. Hold ONE `prevent-app-suspension` blocker while the host reports work (a chat of any CLI Working,
 * or a tracked background job) and the choice allows it: Always, or On power adapter only while the Mac is on the adapter (the default),
 * never with Never. Drops it
 *   - `KEEP_AWAKE.graceMs` after the host reports all work idle (a turn is idle for a moment between steps),
 *   - at once when the choice becomes Never, the Mac goes onto battery under "adapter only", the host goes away, the host is silent for
 *     `KEEP_AWAKE.leaseMs` (hung or dead), or the app quits.
 * It never touches a manual sleep (Apple menu > Sleep, MacBook lid): macOS does not let any app block those.
 */
export class KeepAwakeController {
  private work: KeepAwakeWork = { chats: 0, jobs: 0, mode: KEEP_AWAKE.defaultMode };
  /** IDX-1185 L8: Use anywhere. Holds only on the power adapter, and never for the display. */
  private useAnywhere = false;
  private id: number | null = null;
  private graceTimer: unknown = null;
  private leaseTimer: unknown = null;
  private starts = 0;
  private stops = 0;
  private lastNote: KeepAwakeNote = { holding: false, chats: 0, jobs: 0 };

  constructor(private readonly d: KeepAwakeDeps) {}

  private set(fn: () => void, ms: number): unknown { return (this.d.setTimeout ?? ((f: () => void, t: number) => { const h = setTimeout(f, t); h.unref?.(); return h; }))(fn, ms); }
  private clear(t: unknown): void { (this.d.clearTimeout ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>)))(t); }

  /** The host's latest answer (event or the first ask after connecting). */
  update(work: KeepAwakeWork): void {
    this.work = work;
    if (this.leaseTimer !== null) { this.clear(this.leaseTimer); this.leaseTimer = null; }
    if (work.chats + work.jobs > 0) this.leaseTimer = this.set(() => { this.leaseTimer = null; this.d.log('info', 'keep-awake: nothing heard from the host; letting go'); this.hostGone(); }, KEEP_AWAKE.leaseMs);
    this.evaluate(false, true);
  }

  /** The Mac went onto, or off, the power adapter. */
  powerSourceChanged(): void { this.evaluate(); }

  /**
   * IDX-1185 L8: Use anywhere. Hold the idle-sleep blocker while this is on and the Mac is on the adapter.
   * Off, battery, or quit (dispose) lets go. It never changes the work hold's own rules.
   */
  setUseAnywhere(on: boolean): void {
    this.useAnywhere = on;
    this.evaluate();
  }

  /** The host is gone (socket closed, process exited): nothing is running that needs the Mac awake. */
  hostGone(): void {
    this.work = { ...this.work, chats: 0, jobs: 0 };
    if (this.leaseTimer !== null) { this.clear(this.leaseTimer); this.leaseTimer = null; }
    this.evaluate(true);
  }

  /** Quit: let go now. */
  dispose(): void {
    if (this.graceTimer !== null) { this.clear(this.graceTimer); this.graceTimer = null; }
    if (this.leaseTimer !== null) { this.clear(this.leaseTimer); this.leaseTimer = null; }
    this.release();
    this.emit();
  }

  snapshot(): KeepAwakeSnapshot {
    return { holding: this.id !== null, blockerId: this.id, mode: this.work.mode, chats: this.work.chats, jobs: this.work.jobs, onBattery: this.d.onBattery(), starts: this.starts, stops: this.stops, useAnywhere: this.useAnywhere };
  }

  private allowed(): boolean {
    const { mode } = this.work;
    if (mode === 'never') return false;
    return mode === 'always' || !this.d.onBattery();
  }

  /** Use anywhere holds only on the adapter. It never uses `prevent-display-sleep`. */
  private reachWants(): boolean { return this.useAnywhere && !this.d.onBattery(); }

  /**
   * `now`: no grace (the host is gone, so the idle report that would start one will never come).
   * `fromWork`: the grace applies only when work just went idle. Turning Use anywhere off lets go at once.
   */
  private evaluate(now = false, fromWork = false): void {
    const working = this.work.chats + this.work.jobs > 0;
    const wantWork = working && this.allowed();
    const wantReach = this.reachWants();
    if (wantWork || wantReach) {
      if (this.graceTimer !== null) { this.clear(this.graceTimer); this.graceTimer = null; }
      this.acquire();
    } else if (this.id !== null) {
      if (!working && this.allowed() && !now && fromWork) {
        // Idle: wait the grace out (one timer; a later idle report does not extend it).
        if (this.graceTimer === null) this.graceTimer = this.set(() => { this.graceTimer = null; this.release(); this.emit(); }, KEEP_AWAKE.graceMs);
      } else {
        if (this.graceTimer !== null) { this.clear(this.graceTimer); this.graceTimer = null; }
        this.release();
      }
    }
    this.emit();
  }

  private acquire(): void {
    if (this.id !== null && this.d.blocker.isStarted(this.id)) return;
    try {
      this.id = this.d.blocker.start(KEEP_AWAKE.blockerType);
      this.starts += 1;
    } catch (err) {
      this.id = null;
      this.d.log('warn', `keep-awake: could not start the power blocker: ${String(err)}`);
    }
  }

  private release(): void {
    if (this.id === null) return;
    const id = this.id;
    this.id = null;
    this.stops += 1;
    try { this.d.blocker.stop(id); } catch (err) { this.d.log('warn', `keep-awake: could not stop the power blocker: ${String(err)}`); }
  }

  private emit(): void {
    // A hold that exists only for Use anywhere is not the work indicator. A grace timer still is.
    const workingHold = (this.work.chats + this.work.jobs > 0) && this.allowed();
    const onlyReach = this.id !== null && this.reachWants() && !workingHold && this.graceTimer === null;
    const note: KeepAwakeNote = { holding: this.id !== null && !onlyReach, chats: this.work.chats, jobs: this.work.jobs };
    const l = this.lastNote;
    const changed = l.holding !== note.holding || l.chats !== note.chats || l.jobs !== note.jobs;
    this.lastNote = note;
    if (changed || note.holding) this.d.notify(note);
  }
}
