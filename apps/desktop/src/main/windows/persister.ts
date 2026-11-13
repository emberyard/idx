import type { Log } from '../log';
import type { SavedWindow } from './types';

/**
 * Single funnel for window.saveLayout. Disarmed until restore has finished reading host state,
 * so nothing written during window creation can overwrite the snapshot being restored.
 */
export class WindowPersister {
  private armed = false;
  private readonly pending = new Map<string, () => SavedWindow | undefined>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Saves run one at a time. A slow save must not finish after a newer one and put the old layout back. */
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly save: (w: SavedWindow) => Promise<void>,
    private readonly debounceMs: number,
    private readonly log: Log,
  ) {}

  get isArmed(): boolean { return this.armed; }

  arm(): void { this.armed = true; }

  schedule(id: string, snapshot: () => SavedWindow | undefined): void {
    if (!this.armed) return;
    this.pending.set(id, snapshot);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, this.debounceMs);
  }

  /**
   * IDX-431: a structural change (tab open / close / reorder, a project moved between windows) is written at once,
   * not after the debounce: a crash in that window would lose it. Sizes and positions keep `schedule`.
   */
  scheduleNow(id: string, snapshot: () => SavedWindow | undefined): void {
    if (!this.armed) return;
    this.pending.set(id, snapshot);
    void this.flush();
  }

  /** Forget a pending save (the window is being unregistered). */
  cancel(id: string): void {
    this.pending.delete(id);
  }

  async saveNow(w: SavedWindow): Promise<void> {
    if (!this.armed) return;
    this.pending.delete(w.id);
    await this.enqueue(() => this.safeSave(w));
  }

  async flush(): Promise<void> {
    return this.enqueue(() => this.flushPending());
  }

  /** Queue `job` behind every save already running, and keep the chain alive if one throws. */
  private enqueue(job: () => Promise<void>): Promise<void> {
    const run = this.chain.then(job, job);
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  private async flushPending(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const jobs = [...this.pending.values()];
    this.pending.clear();
    for (const snapshot of jobs) {
      const w = snapshot();
      if (w) await this.safeSave(w);
    }
  }

  private async safeSave(w: SavedWindow): Promise<void> {
    try {
      await this.save(w);
    } catch (err) {
      this.log('warn', `window.saveLayout failed for ${w.id}: ${String(err)}`);
    }
  }
}
