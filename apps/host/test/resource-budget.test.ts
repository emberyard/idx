import { describe, expect, it } from 'vitest';
import { CHAT_PROCESSES } from '@idx/protocol/config';
import { computeBudget, defaultBudgetConfig, parsePressureLevel, parseVmStat, ResourceBudget, type MachineState } from '../src/proc/resource-budget.js';
import { pickStops } from '../src/sessions/chat-lifecycle.js';

const MB = 1024 * 1024;
const GB = 1024 * MB;
const mac = (totalGb: number, availGb: number, pressure: MachineState['pressure'] = 'normal', cpuCount = 8): MachineState => ({ totalBytes: totalGb * GB, availableBytes: availGb * GB, pressure, cpuCount });
const none: Array<{ kind: string; rssBytes: number }> = [];

describe('chat budget maths (IDX-164)', () => {
  it("Rahul's Mac Studio (192 GB, 24 cores, 50% free) comes out large: the ceiling", () => {
    const b = computeBudget({ machine: mac(192, 96, 'normal', 24), liveChats: none });
    expect(b.maxLive).toBe(CHAT_PROCESSES.budget.ceilingChats);
    expect(b.maxLive).toBeGreaterThanOrEqual(24);
    expect(b.idleAutoMinutes).toBe(CHAT_PROCESSES.budget.idleAutoMaxMinutes);
  });

  it('with a measured 1 GB per chat the 25% share is the limit: 48 chats', () => {
    const live = Array.from({ length: 10 }, () => ({ kind: 'claude', rssBytes: GB }));
    expect(computeBudget({ machine: mac(192, 96, 'normal', 24), liveChats: live }).maxLive).toBe(48);
  });

  it('a 16 GB laptop gets a handful, and fewer as free memory drops', () => {
    expect(computeBudget({ machine: mac(16, 6), liveChats: none }).maxLive).toBe(6);
    expect(computeBudget({ machine: mac(16, 8), liveChats: none }).maxLive).toBe(8); // the 4 GB share (25%) / 500 MB; 5 GB is free beyond the reserve
    expect(computeBudget({ machine: mac(16, 4), liveChats: none }).maxLive).toBe(CHAT_PROCESSES.budget.floorChats); // 1 GB of room is below the floor
  });

  it('chats already running count as room, not against it (they are outside "available")', () => {
    const live = Array.from({ length: 6 }, () => ({ kind: 'claude', rssBytes: 500 * MB })); // 3 GB in use
    expect(computeBudget({ machine: mac(16, 3.5), liveChats: live }).maxLive).toBe(7); // 3.5 free + 3 in use - 3 reserve = 3.5 GB (share is 4 GB) / 500 MB
  });

  it('never leaves the reserve free: tiny memory still yields the floor, never zero', () => {
    const b = computeBudget({ machine: mac(8, 1), liveChats: none });
    expect(b.maxLive).toBe(CHAT_PROCESSES.budget.floorChats);
    expect(b.idleAutoMinutes).toBe(CHAT_PROCESSES.budget.idleAutoMinMinutes);
  });

  it('memory pressure: warn (with low available memory) halves the limit and shortens the idle time, critical drops to the floor', () => {
    const ample = computeBudget({ machine: mac(192, 96, 'normal', 24), liveChats: none }, { ...defaultBudgetConfig(), warnHonourBelowFreePct: 0.9 });
    const warn = computeBudget({ machine: mac(192, 96, 'warn', 24), liveChats: none }, { ...defaultBudgetConfig(), warnHonourBelowFreePct: 0.9 });
    const crit = computeBudget({ machine: mac(192, 96, 'critical', 24), liveChats: none });
    expect(warn.maxLive).toBe(ample.maxLive / 2);
    expect(warn.idleAutoMinutes).toBe(CHAT_PROCESSES.budget.idleWarnMinutes);
    expect(crit.maxLive).toBe(CHAT_PROCESSES.budget.floorChats);
    expect(crit.idleAutoMinutes).toBe(CHAT_PROCESSES.budget.idleCriticalMinutes);
  });

  it('warn counts only when available memory is also low (below 25% of RAM); critical always counts', () => {
    // Rahul's Mac: the OS says warn with half the RAM free. Not a shortage: nothing changes.
    const calm = computeBudget({ machine: mac(192, 96, 'normal', 24), liveChats: none });
    const warnRich = computeBudget({ machine: mac(192, 96, 'warn', 24), liveChats: none });
    expect(warnRich.maxLive).toBe(calm.maxLive);
    expect(warnRich.idleAutoMinutes).toBe(calm.idleAutoMinutes);
    expect(warnRich.pressure).toBe('normal');
    // Same warn with 20% free is real.
    const warnLow = computeBudget({ machine: mac(192, 38, 'warn', 24), liveChats: none });
    expect(warnLow.pressure).toBe('warn');
    expect(warnLow.idleAutoMinutes).toBe(CHAT_PROCESSES.budget.idleWarnMinutes);
    expect(warnLow.maxLive).toBeLessThan(computeBudget({ machine: mac(192, 38, 'normal', 24), liveChats: none }).maxLive);
    // The knob moves the line; critical ignores it.
    expect(computeBudget({ machine: mac(192, 96, 'warn', 24), liveChats: none }, { ...defaultBudgetConfig(), warnHonourBelowFreePct: 0.6 }).pressure).toBe('warn');
    expect(computeBudget({ machine: mac(192, 96, 'critical', 24), liveChats: none }).maxLive).toBe(CHAT_PROCESSES.budget.floorChats);
  });

  it('CPU: a 2-core machine is capped at 8 live chats however much memory it has; the floor still wins', () => {
    expect(computeBudget({ machine: mac(128, 100, 'normal', 2), liveChats: none }).maxLive).toBe(8);
    expect(computeBudget({ machine: mac(128, 100, 'normal', 1), liveChats: none }).maxLive).toBe(CHAT_PROCESSES.budget.floorChats);
  });

  it('the automatic idle time grows with free memory, in steps', () => {
    const at = (availGb: number) => computeBudget({ machine: mac(64, availGb), liveChats: none }).idleAutoMinutes;
    expect(at(8)).toBe(5);
    expect(at(20)).toBeGreaterThan(5);
    expect(at(20)).toBeLessThan(60);
    expect(at(20) % 5).toBe(0);
    expect(at(40)).toBe(60);
  });

  it('every knob is in config: changing one changes the answer', () => {
    const cfg = { ...defaultBudgetConfig(), usePct: 0.1, ceilingChats: 200, floorChats: 2 };
    expect(computeBudget({ machine: mac(192, 96, 'normal', 64), liveChats: none }, cfg).maxLive).toBe(Math.floor((192 * GB * 0.1) / (500 * MB)));
  });

  it('measured memory per chat beats the estimate; a still-loading tiny chat does not inflate the limit', () => {
    const big = computeBudget({ machine: mac(16, 8), liveChats: [{ kind: 'claude', rssBytes: GB }, { kind: 'gemini', rssBytes: GB }] });
    expect(big.perChatBytes).toBe(GB);
    const tiny = computeBudget({ machine: mac(16, 8), liveChats: [{ kind: 'claude', rssBytes: 20 * MB }] });
    expect(tiny.perChatBytes).toBe(250 * MB);
  });

  it('the user override wins: an explicit env/maxLive is what pickStops enforces, pressure or not', () => {
    // The lifecycle takes whatever maxLive() returns; start-host returns the env override before the budget.
    const live = [{ id: 'a', lastUsed: 0, idleMs: 99 * 60_000 }, { id: 'b', lastUsed: 1, idleMs: 1 }];
    expect(pickStops(live, { idleStopMs: 0, maxLive: 1 }).overCap).toEqual(['a']);
  });

  it('shedding under pressure never stops a busy chat', () => {
    const crit = computeBudget({ machine: mac(192, 96, 'critical', 24), liveChats: none });
    const live = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, lastUsed: i, idleMs: 60_000, ...(i < 7 ? { busy: 'working' } : {}) }));
    const plan = pickStops(live, { idleStopMs: crit.idleAutoMinutes * 60_000, maxLive: crit.maxLive });
    expect(plan.idle).toEqual(['c7', 'c8', 'c9']);
    expect(plan.overCap).toEqual([]);
  });
});

describe('reading the machine', () => {
  it('vm_stat: free + inactive + speculative pages at the stated page size', () => {
    const out = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                                   387825.\nPages active:                                2956659.\nPages inactive:                              2948617.\nPages speculative:                             34987.\n';
    expect(parseVmStat(out)).toBe((387825 + 2948617 + 34987) * 16384);
    expect(parseVmStat('nothing')).toBeUndefined();
  });
  it('pressure level: 1 normal, 2 warn, 4 critical', () => {
    expect(['1', '2', '4', '', 'x'].map(parsePressureLevel)).toEqual(['normal', 'warn', 'critical', 'normal', 'normal']);
  });
  it('ResourceBudget refreshes from the machine and the live chats, and a sim file can pretend another machine', async () => {
    let machine = mac(192, 96, 'normal', 24);
    let sim: { system?: { pressure?: 'warn'; availableMb?: number } } | undefined;
    const b = new ResourceBudget({ machine: async () => machine, chats: async () => [{ kind: 'claude', rssBytes: GB }], sim: () => sim as never });
    const first = await b.refresh();
    expect(first.maxLive).toBe(48);
    expect(b.current()).toBe(first);
    sim = { system: { pressure: 'warn', availableMb: 30 * 1024 } };
    expect((await b.refresh()).maxLive).toBeLessThan(first.maxLive);
    machine = mac(16, 6, 'normal', 8);
    sim = undefined;
    expect((await b.refresh()).maxLive).toBe(CHAT_PROCESSES.budget.floorChats);
  });
  it('a slower sample does not overwrite a newer one', async () => {
    let releaseOld: (m: MachineState) => void = () => undefined;
    let releaseNew: (m: MachineState) => void = () => undefined;
    const older = new Promise<MachineState>((resolve) => { releaseOld = resolve; });
    const newer = new Promise<MachineState>((resolve) => { releaseNew = resolve; });
    let n = 0;
    const b = new ResourceBudget({ machine: () => (n++ === 0 ? older : newer), chats: async () => [] });
    const first = b.refresh();
    const second = b.refresh();
    releaseNew(mac(192, 10, 'normal', 8));
    await second;
    const kept = b.current().availableBytes;
    releaseOld(mac(192, 90, 'normal', 8));
    await first;
    expect(b.current().availableBytes).toBe(kept);
    expect(kept).toBe(10 * GB);
  });
});
