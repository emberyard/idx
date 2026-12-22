import { logDebug } from '../context.js';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import { CHAT_PROCESSES, UNITS } from '@idx/protocol/config';
import { children } from '@idx/protocol/proc';
import { readPs, type PsRow } from './child-registry.js';

/**
 * IDX-164: how many chat CLIs may stay live, and how long an idle one waits, from the machine's real memory.
 * `computeBudget` is pure (tested on its own); `ResourceBudget` reads the machine and keeps the latest answer.
 */
export type Pressure = 'normal' | 'warn' | 'critical';
export type BudgetConfig = {
  -readonly [K in keyof typeof CHAT_PROCESSES.budget]: number;
};

export interface MachineState {
  totalBytes: number;
  /** Memory a new process could use without squeezing others: macOS free + inactive + speculative pages. */
  availableBytes: number;
  pressure: Pressure;
  cpuCount: number;
}

export interface BudgetInput {
  machine: MachineState;
  /** Resident memory of each live chat CLI group (the CLI plus its children), with its agent. */
  liveChats: ReadonlyArray<{ kind: string; rssBytes: number }>;
  /** Overrides the measured average (tests, simulated machine). */
  perChatBytes?: number | undefined;
  /** IDX-1446: terminal tabs running an agent CLI (Claude terminal chats): their memory sits outside `available` like a chat's. */
  agentTerminals?: ReadonlyArray<{ rssBytes: number }> | undefined;
}

export interface Budget {
  maxLive: number;
  perChatBytes: number;
  /** maxLive x perChatBytes. */
  maxBytes: number;
  /** Idle minutes for Automatic mode at this moment. */
  idleAutoMinutes: number;
  pressure: Pressure;
  totalBytes: number;
  availableBytes: number;
  reserveBytes: number;
  /** IDX-1446: agent terminal tabs counted at this sample (they take a share of `maxLive`; the lifecycle uses the live count). */
  agentTerminals: number;
}

const MB = UNITS.kb * UNITS.kb;
const GB = MB * UNITS.kb;
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

export const defaultBudgetConfig = (): BudgetConfig => ({ ...CHAT_PROCESSES.budget });

/** IDX-1445: the fewest live chats Automatic keeps at normal pressure: `floorChatsSmall` on a Mac with `smallMacGb` or less (or RAM unknown: the careful answer), else `floorChats`. */
export function floorFor(totalBytes: number, cfg: BudgetConfig = defaultBudgetConfig()): number {
  return totalBytes <= cfg.smallMacGb * GB * 1.001 ? cfg.floorChatsSmall : cfg.floorChats;
}

export function computeBudget(i: BudgetInput, cfg: BudgetConfig = defaultBudgetConfig()): Budget {
  const { machine: m } = i;
  // The OS can say "warn" on a large Mac with half its RAM free; that is not a shortage. Critical always counts.
  const freeShare = m.totalBytes > 0 ? m.availableBytes / m.totalBytes : 0;
  const pressure: Pressure = m.pressure === 'warn' && freeShare >= cfg.warnHonourBelowFreePct ? 'normal' : m.pressure;
  const used = i.liveChats.reduce((n, c) => n + c.rssBytes, 0);
  const terminalsUsed = (i.agentTerminals ?? []).reduce((n, c) => n + c.rssBytes, 0);
  const estimate = (kind: string): number => (kind === 'gemini' ? cfg.estimateMbGemini : cfg.estimateMbClaude) * MB;
  // The average of what live chats really use; with none running, the estimate for the agent (Claude, the larger, when unknown).
  const perChatBytes = i.perChatBytes ?? (i.liveChats.length > 0 ? Math.max(used / i.liveChats.length, cfg.measuredMinFraction * estimate('claude')) : estimate('claude'));
  // IDX-1445: the fixed reserve is capped at a share of the RAM, so an 8 GB Mac keeps 2 GB free, not 3 GB of its ~4 GB to spare.
  const reserveBytes = Math.max(Math.min(cfg.minFreeGb * GB, m.totalBytes * cfg.minFreeMaxPct), m.totalBytes * cfg.keepFreePct);
  // What chats may use: a share of the RAM, and no more than what is free once the chats already running are counted
  // in (they sit outside `available`) and the reserve is left alone.
  const roomBytes = Math.max(0, Math.min(m.totalBytes * cfg.usePct, m.availableBytes + used + terminalsUsed - reserveBytes));
  const byCpu = Math.max(1, m.cpuCount) * cfg.maxChatsPerCore;
  // IDX-1445: the floor follows the RAM (2 on 8 GB), and critical pressure goes below it (1 on 8 GB).
  const floor = floorFor(m.totalBytes, cfg);
  const ceiling = Math.max(floor, Math.min(cfg.ceilingChats, byCpu));
  let maxLive = clamp(Math.floor(roomBytes / Math.max(1, perChatBytes)), floor, ceiling);
  if (pressure === 'warn') maxLive = Math.max(floor, Math.floor(maxLive * cfg.warnLimitFactor));
  else if (pressure === 'critical') maxLive = Math.max(1, Math.floor(floor * cfg.criticalFloorFactor));

  // Automatic idle stop: the more memory is free beyond the reserve, the longer an idle chat may stay (cheap to keep, costly to reload).
  const freeFraction = m.totalBytes > 0 ? m.availableBytes / m.totalBytes : 0;
  const lo = reserveBytes / Math.max(1, m.totalBytes);
  const t = clamp((freeFraction - lo) / Math.max(1e-9, cfg.idleAutoFullAtFreePct - lo), 0, 1);
  let idle = cfg.idleAutoMinMinutes + t * (cfg.idleAutoMaxMinutes - cfg.idleAutoMinMinutes);
  if (cfg.idleAutoStepMinutes > 0) idle = Math.max(cfg.idleAutoMinMinutes, Math.round(idle / cfg.idleAutoStepMinutes) * cfg.idleAutoStepMinutes);
  if (pressure === 'warn') idle = Math.min(idle, cfg.idleWarnMinutes);
  else if (pressure === 'critical') idle = Math.min(idle, cfg.idleCriticalMinutes);

  return { maxLive, perChatBytes, maxBytes: maxLive * perChatBytes, idleAutoMinutes: idle, pressure, totalBytes: m.totalBytes, availableBytes: m.availableBytes, reserveBytes, agentTerminals: i.agentTerminals?.length ?? 0 };
}

// ---------- reading the machine ----------

const run = (file: string, args: string[], timeoutMs: number): Promise<string> => new Promise((resolve) => {
  execFile(file, args, { timeout: timeoutMs }, (err, stdout) => resolve(err ? '' : String(stdout)));
});

/** macOS `vm_stat` → bytes of free + inactive + speculative pages (the page size is in its first line: 16 KB on Apple silicon). */
export function parseVmStat(out: string): number | undefined {
  const size = /page size of (\d+) bytes/.exec(out)?.[1];
  const pages = (name: string): number => Number(new RegExp(`^Pages ${name}:\\s+(\\d+)`, 'm').exec(out)?.[1] ?? Number.NaN);
  const n = pages('free') + pages('inactive') + pages('speculative');
  return size && Number.isFinite(n) ? n * Number(size) : undefined;
}

/** macOS `kern.memorystatus_vm_pressure_level`: 1 normal, 2 warn, 4 critical. */
export function parsePressureLevel(out: string): Pressure {
  const n = Number(out.trim());
  return n >= 4 ? 'critical' : n >= 2 ? 'warn' : 'normal';
}

export async function readMachine(timeoutMs: number = CHAT_PROCESSES.budget.readTimeoutMs): Promise<MachineState> {
  const totalBytes = totalmem();
  const cpuCount = cpus().length || 1;
  if (process.platform === 'darwin') {
    const [vm, level] = await Promise.all([run('vm_stat', [], timeoutMs), run('sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], timeoutMs)]);
    return { totalBytes, cpuCount, availableBytes: parseVmStat(vm) ?? freemem(), pressure: level ? parsePressureLevel(level) : 'normal' };
  }
  let availableBytes = freemem();
  if (process.platform === 'linux') {
    try {
      const kb = /^MemAvailable:\s+(\d+) kB/m.exec(readFileSync('/proc/meminfo', 'utf8'))?.[1];
      if (kb) availableBytes = Number(kb) * UNITS.kb;
    } catch { /* keep os.freemem() */ }
  }
  return { totalBytes, cpuCount, availableBytes, pressure: 'normal' };
}

/** Resident memory of each chat CLI group IDX started (Claude, Gemini, Antigravity), from `ps`. */
export async function readChatMemory(ps: () => Promise<PsRow[]> = readPs, list: typeof children.list = () => children.list()): Promise<Array<{ kind: string; rssBytes: number }>> {
  const rows = await ps();
  const byGroup = new Map<number, number>();
  for (const r of rows) byGroup.set(r.pgid, (byGroup.get(r.pgid) ?? 0) + r.rssKb * UNITS.kb);
  const out: Array<{ kind: string; rssBytes: number }> = [];
  for (const c of list()) {
    if (!c.sessionId || c.kind === 'pty' || c.kind === 'probe') continue;
    const rss = byGroup.get(c.pid);
    if (rss !== undefined) out.push({ kind: c.kind, rssBytes: rss });
  }
  return out;
}

/** IDX-1446: chat slots left once the agent terminal tabs are counted: `maxLive` minus the tabs, never below 1 (the chat in use keeps its CLI). */
export function chatSlots(maxLive: number, agentTerminals: number): number {
  return Math.max(1, maxLive - Math.max(0, agentTerminals));
}

/**
 * IDX-1446: warn before one more agent starts? Only at critical pressure, only when the agents running (chat CLIs + agent terminal
 * tabs) already fill the limit, and once per cooldown. It only warns: the start goes ahead, and nothing busy is ever stopped.
 */
export function shouldWarnLowMemory(b: Pick<Budget, 'pressure' | 'maxLive'>, agents: number, now: number, lastWarnedAt: number, cooldownMs: number = CHAT_PROCESSES.lowMemory.cooldownMs): boolean {
  return b.pressure === 'critical' && agents >= b.maxLive && now - lastWarnedAt >= cooldownMs;
}

/** IDX-1446: one `ps` row with its parent (a shell's job runs in its own process group, so a tab is followed by parent links). */
export interface ProcRow { pid: number; ppid: number; rssKb: number; command: string }
export function parseProcRows(out: string): ProcRow[] {
  const rows: ProcRow[] = [];
  for (const line of out.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), ppid: Number(m[2]), rssKb: Number(m[3]), command: m[4] ?? '' });
  }
  return rows;
}
const readProcRows = (): Promise<ProcRow[]> => new Promise((resolve) => {
  execFile('ps', ['-axo', 'pid=,ppid=,rss=,command='], { maxBuffer: CHAT_PROCESSES.psMaxBytes, timeout: CHAT_PROCESSES.budget.readTimeoutMs }, (err, stdout) => resolve(err ? [] : parseProcRows(stdout)));
});

const RUNNERS = ['node', 'bun', 'deno'];
const fileName = (t: string): string => t.slice(t.lastIndexOf('/') + 1);
/** IDX-1446: argv[0] is one of the agent CLIs by file name (`claude`), or argv[1] is and argv[0] runs scripts (`node /usr/local/bin/claude`). */
export function isAgentCommand(command: string, names: readonly string[] = CHAT_PROCESSES.terminalAgentCommands): boolean {
  const [a = '', b = ''] = command.split(' ');
  return names.includes(fileName(a)) || (RUNNERS.includes(fileName(a)) && names.includes(fileName(b)));
}

export interface TerminalTree { pid: number; rssBytes: number; agent: boolean }
/** IDX-1446: for each tab's shell pid, the memory of the shell and every process under it, and whether an agent CLI runs there. */
export function terminalTrees(shellPids: readonly number[], rows: readonly ProcRow[]): TerminalTree[] {
  const kids = new Map<number, ProcRow[]>();
  for (const r of rows) { const k = kids.get(r.ppid); if (k) k.push(r); else kids.set(r.ppid, [r]); }
  const byPid = new Map(rows.map((r) => [r.pid, r]));
  const out: TerminalTree[] = [];
  for (const pid of shellPids) {
    const root = byPid.get(pid);
    if (!root) continue;
    let rss = 0;
    let agent = false;
    const seen = new Set<number>();
    const stack = [root];
    while (stack.length > 0) {
      const r = stack.pop()!;
      if (seen.has(r.pid)) continue;
      seen.add(r.pid);
      rss += r.rssKb * UNITS.kb;
      if (r.pid !== pid && isAgentCommand(r.command)) agent = true;
      for (const k of kids.get(r.pid) ?? []) stack.push(k);
    }
    out.push({ pid, rssBytes: rss, agent });
  }
  return out;
}

/** IDX-1446: the tabs that count as an agent now: an agent CLI seen in the tab's tree at the last sample, or launched by IDX within the grace. */
export function countedTabs<T extends { pid: number; agentLaunch: boolean; agentAt: number }>(tabs: readonly T[], sampledAgentPids: ReadonlySet<number>, now: number, graceMs: number = CHAT_PROCESSES.terminalAgentGraceMs): T[] {
  return tabs.filter((t) => sampledAgentPids.has(t.pid) || (t.agentLaunch && now - t.agentAt < graceMs));
}

/** Test-only: pretend another machine (env `IDX_CHAT_BUDGET_SIM_FILE`, a JSON file re-read at each refresh). */
export interface BudgetSim { system?: { totalMb?: number; availableMb?: number; pressure?: Pressure; cpuCount?: number; perChatMb?: number }; config?: Partial<BudgetConfig> }

export interface ResourceBudgetDeps {
  machine?: () => Promise<MachineState>;
  chats?: () => Promise<Array<{ kind: string; rssBytes: number }>>;
  /** IDX-1446: every terminal tab now (shell pid, whether IDX launched an agent in it, and when); absent = none. */
  terminals?: () => ReadonlyArray<{ pid: number; agentLaunch: boolean; agentAt: number }>;
  /** Their process trees (tests); default reads `ps` with parent links. */
  terminalTrees?: (pids: readonly number[]) => Promise<TerminalTree[]>;
  now?: () => number;
  /** Re-read at each refresh; may change the machine or config while the host runs. */
  sim?: (() => BudgetSim | undefined) | undefined;
  log?: ((m: string) => void) & { debug?: (m: string) => void };
}

/** Keeps the latest budget; `current()` is synchronous so the lifecycle check and the start path never wait on `vm_stat`. */
export class ResourceBudget {
  private latest: Budget;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastKey = '';
  private lastLine = '';
  #agentPids: ReadonlySet<number> = new Set();
  /** IDX-1446: shell pids of the tabs where an agent CLI ran at the last sample (with `countedTabs` for the live count). */
  agentTabPids(): ReadonlySet<number> { return this.#agentPids; }
  constructor(private readonly deps: ResourceBudgetDeps = {}) {
    // Until the first read: the machine's RAM with the reserve and share assumed free, the estimate per chat.
    const cfg = defaultBudgetConfig();
    const total = totalmem();
    this.latest = computeBudget({ machine: { totalBytes: total, availableBytes: total * (cfg.keepFreePct + cfg.usePct), pressure: 'normal', cpuCount: cpus().length || 1 }, liveChats: [] }, cfg);
  }

  current(): Budget { return this.latest; }

  #sample = 0;

  async refresh(): Promise<Budget> {
    const sample = ++this.#sample;
    const sim = this.deps.sim?.();
    const cfg = { ...defaultBudgetConfig(), ...(sim?.config ?? {}) };
    const allTabs = this.deps.terminals?.() ?? [];
    const readTrees = this.deps.terminalTrees ?? (async (pids: readonly number[]) => (pids.length === 0 ? [] : terminalTrees(pids, await readProcRows())));
    const [real, chats, trees] = await Promise.all([(this.deps.machine ?? readMachine)(), (this.deps.chats ?? readChatMemory)(), readTrees(allTabs.map((t) => t.pid))]);
    if (sample !== this.#sample) return this.latest;
    this.#agentPids = new Set(trees.filter((t) => t.agent).map((t) => t.pid));
    const counted = new Set(countedTabs(allTabs, this.#agentPids, (this.deps.now ?? Date.now)()).map((t) => t.pid));
    const tabs = trees.filter((t) => counted.has(t.pid));
    const s = sim?.system;
    const machine: MachineState = {
      totalBytes: s?.totalMb !== undefined ? s.totalMb * MB : real.totalBytes,
      availableBytes: s?.availableMb !== undefined ? s.availableMb * MB : real.availableBytes,
      pressure: s?.pressure ?? real.pressure,
      cpuCount: s?.cpuCount ?? real.cpuCount,
    };
    this.latest = computeBudget({ machine, liveChats: chats, agentTerminals: tabs, perChatBytes: s?.perChatMb !== undefined ? s.perChatMb * MB : undefined }, cfg);
    const b = this.latest;
    const line = `chat budget: up to ${b.maxLive} live (${Math.round(b.perChatBytes / MB)} MB each; ${b.agentTerminals} agent terminal(s) count), idle stop ${b.idleAutoMinutes} min, ${Math.round(b.availableBytes / GB)} of ${Math.round(b.totalBytes / GB)} GB available, pressure ${b.pressure}`;
    // ticket 1867: a normal log line only when the limit or the pressure changes; the moving numbers are for developers.
    const key = `${b.maxLive} ${b.pressure}`;
    if (key !== this.lastKey) { this.lastKey = key; this.deps.log?.(line); }
    else if (line !== this.lastLine) logDebug(this.deps.log, line);
    this.lastLine = line;
    return b;
  }

  /** `intervalMs` defaults to config; the live lifecycle test passes its fast check interval. */
  start(intervalMs: number = CHAT_PROCESSES.budget.refreshMs): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.refresh().catch(() => undefined); }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

/** Reads the JSON sim file named by the env var, or undefined (missing, unreadable, or not set). */
export function simFromEnv(path: string | undefined): (() => BudgetSim | undefined) | undefined {
  if (!path) return undefined;
  return () => { try { return JSON.parse(readFileSync(path, 'utf8')) as BudgetSim; } catch { return undefined; } };
}
