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

export interface KeepAwakeSnapshot { holding: boolean; blockerId: number | null; mode: KeepAwakeWork['mode']; chats: number; jobs: number; onBattery: boolean; starts: number; stops: number }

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
    if (work.chats + work.jobs + (work.waiting ?? 0) + (work.held ?? 0) > 0 || work.phone === true) this.leaseTimer = this.set(() => { this.leaseTimer = null; this.d.log('info', 'keep-awake: nothing heard from the host; letting go'); this.hostGone(); }, KEEP_AWAKE.leaseMs);
    this.evaluate();
  }

  /** The Mac went onto, or off, the power adapter. */
  powerSourceChanged(): void { this.evaluate(); }

  /** The host is gone (socket closed, process exited): nothing is running that needs the Mac awake. */
  hostGone(): void {
    this.work = { ...this.work, chats: 0, jobs: 0, waiting: 0, held: 0, phone: false };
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
    return { holding: this.id !== null, blockerId: this.id, mode: this.work.mode, chats: this.work.chats, jobs: this.work.jobs, onBattery: this.d.onBattery(), starts: this.starts, stops: this.stops };
  }

  private allowed(): boolean {
    const { mode } = this.work;
    if (mode === 'never') return false;
    return mode === 'always' || !this.d.onBattery();
  }

  /** IDX-1185: Labs "Keep the Mac awake for the phone": only on the power adapter, never with Never. */
  private phoneWants(): boolean {
    return this.work.phone === true && this.work.mode !== 'never' && !this.d.onBattery();
  }

  /** `now`: no grace (the host is gone, so the idle report that would start one will never come). */
  private evaluate(now = false): void {
    const working = this.work.chats + this.work.jobs + (this.work.waiting ?? 0) > 0;
    // IDX-1265: a chat the person keeps awake on purpose holds whatever the mode and the power source (their explicit choice, for that chat).
    const held = (this.work.held ?? 0) > 0;
    if (held || (working && this.allowed()) || this.phoneWants()) {
      if (this.graceTimer !== null) { this.clear(this.graceTimer); this.graceTimer = null; }
      this.acquire();
    } else if (this.id !== null) {
      if (!working && this.allowed() && !now) {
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
    try {
      this.d.blocker.stop(id);
    } catch (err) {
      // The assertion is still held. Leave the id so the next release (host gone, quit) tries that same blocker again.
      this.d.log('warn', `keep-awake: could not stop the power blocker: ${String(err)}`);
      return;
    }
    this.id = null;
    this.stops += 1;
  }

  private emit(): void {
    // IDX-1185: a hold that is only for the phone is not "chats are working", so the windows' indicator stays quiet for it.
    const onlyPhone = this.id !== null && this.phoneWants() && this.graceTimer === null && (this.work.held ?? 0) === 0 && !(this.work.chats + this.work.jobs + (this.work.waiting ?? 0) > 0 && this.allowed());
    const waiting = this.work.waiting ?? 0;
    const note: KeepAwakeNote = { holding: this.id !== null && !onlyPhone, chats: this.work.chats, jobs: this.work.jobs, ...(waiting > 0 ? { waiting } : {}) };
    const l = this.lastNote;
    const changed = l.holding !== note.holding || l.chats !== note.chats || l.jobs !== note.jobs || l.waiting !== note.waiting;
    this.lastNote = note;
    if (changed || note.holding) this.d.notify(note);
  }
}
