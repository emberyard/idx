import { afterEach, describe, expect, it, vi } from 'vitest';
import { orphanReason, startOrphanWatch, type OrphanWatchDeps } from '../src/lifecycle/orphan-watch.js';

/** IDX-1334: a desktop-started host that lost its desktop stops itself; see the rule in orphan-watch.ts. */
const base = { ppid: () => 1, startPpid: 500, fullClients: () => 0, lockPid: () => 42, selfPid: 42, graceMs: 20_000 };
afterEach(() => { vi.useRealTimers(); });

describe('IDX-1334 orphan host rule', () => {
  it('host.json naming another pid stops it at once, desktop or not', () => {
    expect(orphanReason({ ...base, ppid: () => 500, lockPid: () => 77 }, { since: null }, 0)).toMatch(/pid 77/);
  });
  it('with its desktop alive it never stops', () => {
    const alone = { since: null };
    for (const t of [0, 60_000, 600_000]) expect(orphanReason({ ...base, ppid: () => 500 }, alone, t)).toBeNull();
  });
  it('orphaned with no app connection: stops only after the grace', () => {
    const alone = { since: null };
    expect(orphanReason(base, alone, 0)).toBeNull();
    expect(orphanReason(base, alone, 19_999)).toBeNull();
    expect(orphanReason(base, alone, 20_000)).toMatch(/desktop is gone/);
  });
  it('an app connection (an adopting desktop, the phone relay) keeps it and restarts the grace', () => {
    const alone = { since: null };
    let clients = 0;
    const d = { ...base, fullClients: () => clients };
    expect(orphanReason(d, alone, 0)).toBeNull();
    clients = 1;
    expect(orphanReason(d, alone, 30_000)).toBeNull();
    clients = 0;
    expect(orphanReason(d, alone, 31_000)).toBeNull();
    expect(orphanReason(d, alone, 51_000)).toMatch(/desktop is gone/);
  });
  it('a missing or unreadable host.json alone does not stop it', () => {
    expect(orphanReason({ ...base, ppid: () => 500, lockPid: () => null }, { since: null }, 0)).toBeNull();
  });
  it('the watch calls stop once, then stops polling', async () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    let t = 0;
    const deps: OrphanWatchDeps = { ...base, intervalMs: 2_000, now: () => t, log: () => {}, stop };
    startOrphanWatch(deps);
    for (let i = 0; i < 20; i++) { t += 2_000; await vi.advanceTimersByTimeAsync(2_000); }
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
