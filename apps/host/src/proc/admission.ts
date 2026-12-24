import type { Pressure } from './resource-budget.js';

/**
 * ticket 1919: one rule for every agent the app starts by itself (workers, try lanes, scheduled runs): is there room on this Mac for
 * one more? The person's own sends never ask. Each kind registers what it has running (`null` = a start claimed, no chat yet).
 * Counted against the resource budget's slots, with everything else that is working. One app-started agent may always run, so
 * nothing waits for ever (a lead waiting on its own worker cannot block it).
 */
export class Admission {
  private readonly sources: Array<() => ReadonlyArray<string | null>> = [];

  constructor(private readonly d: { slots(): number; pressure(): Pressure; /** Chats working now. */ busy(): readonly string[] }) {}

  add(running: () => ReadonlyArray<string | null>): void { this.sources.push(running); }

  /** How many more the app may start now. */
  free(): number {
    const all = this.sources.flatMap((f) => [...f()]);
    const ids = new Set(all.filter((x): x is string => x !== null));
    const app = ids.size + all.filter((x) => x === null).length;
    const room = this.d.pressure() === 'critical' ? 0 : Math.max(0, this.d.slots() - app - this.d.busy().filter((id) => !ids.has(id)).length);
    return app === 0 ? Math.max(1, room) : room;
  }
}
