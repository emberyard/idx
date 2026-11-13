import worker from '../src/index.js';
import { MacRoom as DeployedRoom } from '../src/room.js';

/**
 * Vitest binds this subclass so a test can freeze `now`.
 * Production wrangler uses `src/index.ts`, which exports `MacRoom` from `room.ts`.
 * That class has no `setClockForTests`, so a Durable Object RPC cannot set the clock.
 */
export class MacRoom extends DeployedRoom {
  private nowFn: (() => number) | undefined;

  setClockForTests(fn: () => number): void { this.nowFn = fn; }

  /** Hibernation drops in-memory timers and keeps the Durable Object alarm. */
  dropAuthTimersForTests(): void {
    for (const timer of this.authTimers.values()) clearTimeout(timer);
    this.authTimers.clear();
  }

  protected override now(): number { return this.nowFn ? this.nowFn() : super.now(); }
}

export default worker;
