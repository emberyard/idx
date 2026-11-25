import { describe, expect, it } from 'vitest';
import { CHAT_PROCESSES } from '@idx/protocol/config';
import { chatSlots, computeBudget, countedTabs, defaultBudgetConfig, floorFor, isAgentCommand, parseProcRows, parsePressureLevel, parseVmStat, ResourceBudget, shouldWarnLowMemory, terminalTrees, type ProcRow, type MachineState } from '../src/proc/resource-budget.js';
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
    expect(b.maxLive).toBe(CHAT_PROCESSES.budget.floorChatsSmall); // IDX-1445: an 8 GB Mac's floor is 2
    expect(computeBudget({ machine: mac(16, 1), liveChats: none }).maxLive).toBe(CHAT_PROCESSES.budget.floorChats);
    expect(b.idleAutoMinutes).toBe(CHAT_PROCESSES.budget.idleAutoMinMinutes);
  });

  it('memory pressure: warn (with low available memory) halves the limit and shortens the idle time, critical drops below the floor (IDX-1445)', () => {
    const ample = computeBudget({ machine: mac(192, 96, 'normal', 24), liveChats: none }, { ...defaultBudgetConfig(), warnHonourBelowFreePct: 0.9 });
    const warn = computeBudget({ machine: mac(192, 96, 'warn', 24), liveChats: none }, { ...defaultBudgetConfig(), warnHonourBelowFreePct: 0.9 });
    const crit = computeBudget({ machine: mac(192, 96, 'critical', 24), liveChats: none });
    expect(warn.maxLive).toBe(ample.maxLive / 2);
    expect(warn.idleAutoMinutes).toBe(CHAT_PROCESSES.budget.idleWarnMinutes);
    expect(crit.maxLive).toBe(Math.max(1, Math.floor(CHAT_PROCESSES.budget.floorChats * CHAT_PROCESSES.budget.criticalFloorFactor)));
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
    expect(computeBudget({ machine: mac(192, 96, 'critical', 24), liveChats: none }).maxLive).toBe(Math.max(1, Math.floor(CHAT_PROCESSES.budget.floorChats * CHAT_PROCESSES.budget.criticalFloorFactor)));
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

describe('small Macs (IDX-1445, bug-bash #10): Automatic follows the RAM instead of a fixed 4', () => {
  it('an 8 GB Mac gets 2 when memory is short, more when it is free, and 1 at critical pressure', () => {
    expect(computeBudget({ machine: mac(8, 1), liveChats: none }).maxLive).toBe(2);
    expect(computeBudget({ machine: mac(8, 2), liveChats: none }).maxLive).toBe(2);
    expect(computeBudget({ machine: mac(8, 3.5), liveChats: none }).maxLive).toBe(3); // 3.5 GB free - 2 GB reserve = 1.5 GB / 500 MB
    expect(computeBudget({ machine: mac(8, 5), liveChats: none }).maxLive).toBe(4); // the 25% share (2 GB) / 500 MB
    for (const avail of [1, 2, 3.5, 5]) expect(computeBudget({ machine: mac(8, avail, 'critical'), liveChats: none }).maxLive).toBe(1);
  });

  it('the reserve is a share of the RAM below 12 GB (2 GB on 8 GB), the fixed 3 GB above', () => {
    expect(computeBudget({ machine: mac(8, 3), liveChats: none }).reserveBytes).toBe(2 * GB);
    expect(computeBudget({ machine: mac(16, 3), liveChats: none }).reserveBytes).toBe(3 * GB);
    expect(floorFor(8 * GB)).toBe(CHAT_PROCESSES.budget.floorChatsSmall);
    expect(floorFor(16 * GB)).toBe(CHAT_PROCESSES.budget.floorChats);
  });

  it('warn on an 8 GB Mac never goes under its floor of 2; bigger Macs keep the floor of 4 at normal and warn', () => {
    expect(computeBudget({ machine: mac(8, 1, 'warn'), liveChats: none }).maxLive).toBe(2);
    expect(computeBudget({ machine: mac(16, 3, 'warn'), liveChats: none }).maxLive).toBe(4);
    expect(computeBudget({ machine: mac(16, 3, 'critical'), liveChats: none }).maxLive).toBe(2);
  });

  it('at critical on 8 GB, shedding goes down to 1 idle chat but never stops a busy one', () => {
    const crit = computeBudget({ machine: mac(8, 1, 'critical'), liveChats: none });
    const live = [
      { id: 'busy1', lastUsed: 0, idleMs: 60_000, busy: 'working' },
      { id: 'busy2', lastUsed: 1, idleMs: 60_000, busy: 'waiting for you' },
      { id: 'idle1', lastUsed: 2, idleMs: 1_000 },
      { id: 'idle2', lastUsed: 3, idleMs: 1_000 },
    ];
    const plan = pickStops(live, { idleStopMs: 0, maxLive: crit.maxLive });
    expect(plan.overCap.sort()).toEqual(['idle1', 'idle2']);
    expect(plan.overCap).not.toContain('busy1');
    expect(plan.overCap).not.toContain('busy2');
  });
});

describe('Claude terminals count in the budget (IDX-1446, bug-bash #21)', () => {
  it('ten Claude terminals on an 8 GB Mac leave one chat slot, not ten more', () => {
    const b = computeBudget({ machine: mac(8, 3.5), liveChats: none, agentTerminals: Array.from({ length: 10 }, () => ({ rssBytes: 300 * MB })) });
    expect(b.agentTerminals).toBe(10);
    expect(chatSlots(b.maxLive, b.agentTerminals)).toBe(1);
    // The one slot goes to the most recently used chat; every other idle chat CLI is over the limit.
    const slots = chatSlots(b.maxLive, b.agentTerminals);
    const idle = [{ id: 'front', lastUsed: 9, idleMs: 0 }, { id: 'old1', lastUsed: 1, idleMs: 9e5 }, { id: 'old2', lastUsed: 2, idleMs: 9e5 }];
    expect(pickStops(idle, { idleStopMs: 0, maxLive: slots }).overCap.sort()).toEqual(['old1', 'old2']);
    // A busy chat holds the slot itself and is never stopped; the idle ones stop (they resume on the next message).
    const withBusy = [...idle, { id: 'busy', lastUsed: 0, idleMs: 9e5, busy: 'working' }];
    const plan = pickStops(withBusy, { idleStopMs: 0, maxLive: slots });
    expect(plan.overCap).not.toContain('busy');
    expect(plan.overCap.sort()).toEqual(['front', 'old1', 'old2']);
  });

  it('terminal memory sits outside "available", like a running chat: it counts as room, not against it', () => {
    const without = computeBudget({ machine: mac(16, 3.5), liveChats: none });
    const withTabs = computeBudget({ machine: mac(16, 3.5), liveChats: none, agentTerminals: [{ rssBytes: GB }, { rssBytes: GB }] });
    expect(withTabs.maxLive).toBeGreaterThan(without.maxLive);
    expect(chatSlots(withTabs.maxLive, 2)).toBe(withTabs.maxLive - 2);
  });

  it('chatSlots never drops below 1', () => {
    expect(chatSlots(4, 0)).toBe(4);
    expect(chatSlots(4, 3)).toBe(1);
    expect(chatSlots(2, 9)).toBe(1);
  });

  it('ResourceBudget counts a tab while an agent CLI runs in it (also typed by hand), or just after IDX launched one', async () => {
    let now = 1_000_000;
    let tabs = [{ pid: 11, agentLaunch: true, agentAt: now }, { pid: 12, agentLaunch: false, agentAt: 0 }, { pid: 13, agentLaunch: false, agentAt: 0 }];
    let agentIn = new Set([12]); // 12: `claude` typed by hand in a plain shell; 11: IDX launched claude, not up yet
    const b = new ResourceBudget({ machine: async () => mac(8, 3.5), chats: async () => [], now: () => now, terminals: () => tabs,
      terminalTrees: async (pids) => pids.map((pid) => ({ pid, rssBytes: 300 * MB, agent: agentIn.has(pid) })) });
    expect((await b.refresh()).agentTerminals).toBe(2);
    expect([...b.agentTabPids()]).toEqual([12]);
    now += CHAT_PROCESSES.terminalAgentGraceMs; // the grace is over and the CLI in tab 11 never showed up (the person quit it)
    expect((await b.refresh()).agentTerminals).toBe(1);
    agentIn = new Set([11, 12]);
    expect((await b.refresh()).agentTerminals).toBe(2);
    tabs = [];
    expect((await b.refresh()).agentTerminals).toBe(0);
  });

  it('a tab is followed through its process tree: memory of the shell and everything under it, agent by file name', () => {
    const rows: ProcRow[] = [
      { pid: 100, ppid: 1, rssKb: 4_000, command: '/bin/zsh --login' },
      { pid: 101, ppid: 100, rssKb: 300_000, command: 'node /usr/local/bin/claude --resume x' },
      { pid: 102, ppid: 101, rssKb: 50_000, command: 'node /mcp/server.js' },
      { pid: 200, ppid: 1, rssKb: 4_000, command: '/bin/zsh --login' },
      { pid: 201, ppid: 200, rssKb: 9_000, command: 'vim notes-about-claude.md' },
      { pid: 300, ppid: 1, rssKb: 4_000, command: '/bin/zsh --login' },
      { pid: 301, ppid: 300, rssKb: 280_000, command: '/Users/me/.local/bin/claude' },
    ];
    expect(terminalTrees([100, 200, 300, 999], rows)).toEqual([
      { pid: 100, rssBytes: 354_000 * 1024, agent: true },
      { pid: 200, rssBytes: 13_000 * 1024, agent: false },
      { pid: 300, rssBytes: 284_000 * 1024, agent: true },
    ]);
    expect(isAgentCommand('claude')).toBe(true);
    expect(isAgentCommand('grep claude log.txt')).toBe(false);
    expect(parseProcRows('  101   100 300000 node /usr/local/bin/claude\n')).toEqual([{ pid: 101, ppid: 100, rssKb: 300_000, command: 'node /usr/local/bin/claude' }]);
  });

  it('countedTabs: sampled agent tabs, plus IDX launches inside the grace', () => {
    const t = [{ pid: 1, agentLaunch: true, agentAt: 0 }, { pid: 2, agentLaunch: true, agentAt: 90_000 }, { pid: 3, agentLaunch: false, agentAt: 100_000 }];
    expect(countedTabs(t, new Set([3]), 100_000).map((x) => x.pid)).toEqual([2, 3]);
  });

  it('warns before another agent starts only at critical pressure with the limit full, once per cooldown', () => {
    const crit = { pressure: 'critical' as const, maxLive: 1 };
    expect(shouldWarnLowMemory(crit, 1, 1_000_000, Number.NEGATIVE_INFINITY)).toBe(true);
    expect(shouldWarnLowMemory(crit, 0, 1_000_000, Number.NEGATIVE_INFINITY)).toBe(false);
    expect(shouldWarnLowMemory({ pressure: 'warn', maxLive: 1 }, 5, 1_000_000, Number.NEGATIVE_INFINITY)).toBe(false);
    expect(shouldWarnLowMemory(crit, 3, 1_000_000, 1_000_000 - CHAT_PROCESSES.lowMemory.cooldownMs + 1)).toBe(false);
    expect(shouldWarnLowMemory(crit, 3, 1_000_000, 1_000_000 - CHAT_PROCESSES.lowMemory.cooldownMs)).toBe(true);
  });
});
