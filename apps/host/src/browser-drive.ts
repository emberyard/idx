import { randomUUID } from 'node:crypto';
import { PANES_DRIVE } from '@idx/protocol/config-panes';
import type { BrowserDriveAsk, BrowserDriveEvent, BrowserDriveResult } from '@idx/protocol/browser-drive';

/**
 * The host asks the app to drive the browser, then waits for the app to report what happened.
 * One desktop process answers. A second answer for the same id is ignored.
 */
export class BrowserDriveHub {
  private readonly pending = new Map<string, { resolve: (r: BrowserDriveResult) => void; timer: ReturnType<typeof setTimeout> }>();

  constructor(private readonly d: {
    broadcast: (event: BrowserDriveEvent) => void;
    timeoutMs?: number;
    newId?: () => string;
  }) {}

  ask(req: BrowserDriveAsk): Promise<BrowserDriveResult> {
    const id = this.d.newId?.() ?? randomUUID();
    const timeoutMs = this.d.timeoutMs ?? PANES_DRIVE.waitMs;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ id, ok: false, error: PANES_DRIVE.copy.timedOut });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.d.broadcast({ id, ...req });
    });
  }

  answer(result: BrowserDriveResult): void {
    const wait = this.pending.get(result.id);
    if (!wait) return;
    clearTimeout(wait.timer);
    this.pending.delete(result.id);
    wait.resolve(result);
  }
}
