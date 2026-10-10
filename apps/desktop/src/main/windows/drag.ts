import type { Point } from '../../shared/bridge';

export interface DragDeps {
  move(projectId: string, to: string | 'new', opts: { at?: Point; index?: number }): void;
  windowAt(p: Point): string | undefined;
  /** OS cursor in screen coordinates (DOM dragend coordinates are unreliable on macOS). */
  cursor(): Point;
  broadcast(active: { projectId: string } | null): void;
  graceMs: number;
}

interface ActiveDrag {
  projectId: string;
  source: string;
  timer: ReturnType<typeof setTimeout> | null;
}

export class DragCoordinator {
  private active: ActiveDrag | null = null;

  constructor(private readonly d: DragDeps) {}

  start(sourceWindowId: string, projectId: string): void {
    this.finish();
    this.active = { projectId, source: sourceWindowId, timer: null };
    this.d.broadcast({ projectId });
  }

  drop(targetWindowId: string, index: number): void {
    const a = this.active;
    if (!a) return;
    if (targetWindowId !== a.source) this.d.move(a.projectId, targetWindowId, { index });
    this.finish();
  }

  /** dragend in the source window. Waits graceMs because a drop IPC from another renderer may arrive later. */
  end(sourceWindowId: string): void {
    const a = this.active;
    if (!a || a.source !== sourceWindowId || a.timer) return;
    a.timer = setTimeout(() => {
      if (this.active !== a) return;
      const at = this.d.cursor();
      const over = this.d.windowAt(at);
      if (over === undefined) this.d.move(a.projectId, 'new', { at });
      else if (over !== a.source) this.d.move(a.projectId, over, {});
      this.finish();
    }, this.d.graceMs);
  }

  private finish(): void {
    if (!this.active) return;
    if (this.active.timer) clearTimeout(this.active.timer);
    this.active = null;
    this.d.broadcast(null);
  }
}
