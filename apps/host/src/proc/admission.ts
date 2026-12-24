import { cpus } from 'node:os';
import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import type { Pressure } from './resource-budget.js';

/**
 * ticket 1919: one rule for every agent the app starts by itself (workers, try lanes, scheduled runs): is there room on this Mac for
 * one more? The person's own sends never ask. Each kind registers what it has running (`null` = a start claimed, no chat yet).
 * The limit for the whole Mac is a few agents from its cores, one under memory pressure (never more than the resource budget's
 * slots), and everything else that is working counts against it. One app-started agent may always run, so nothing waits for ever
 * (a lead waiting on its own worker cannot block it).
 */
export class Admission {
  private readonly sources: Array<() => ReadonlyArray<string | null>> = [];

  constructor(private readonly d: { slots(): number; pressure(): Pressure; /** Chats working now. */ busy(): readonly string[]; cores?: number }) {}

  add(running: () => ReadonlyArray<string | null>): void { this.sources.push(running); }

  /** How many more the app may start now. */
  free(): number {
    const all = this.sources.flatMap((f) => [...f()]);
    const ids = new Set(all.filter((x): x is string => x !== null));
    const app = ids.size + all.filter((x) => x === null).length;
    const byCores = Math.max(1, Math.floor((this.d.cores ?? cpus().length) / ORCHESTRATION.coresPerAgent));
    const limit = this.d.pressure() === 'normal' ? Math.min(this.d.slots(), byCores) : 1;
    const room = Math.max(0, limit - app - this.d.busy().filter((id) => !ids.has(id)).length);
    return app === 0 ? Math.max(1, room) : room;
  }
}
