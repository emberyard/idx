import { join } from 'node:path';
import type { DriverRegistry } from '@idx/protocol/driver';
import { afterAll, describe, expect, it } from 'vitest';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService, type SessionServiceDeps } from '../src/sessions/session-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/**
 * Ticket 1875: seeded random walks over the real session service with fake drivers. After every step:
 *   - working / needs_you only while a CURRENT process has an open turn or an open request (a terminal chat: while its last signal says so);
 *   - a chat with an open turn never says done or idle.
 * Re-run one walk with IDX_SEED=<seed> IDX_WALKS=1.
 */
const BASE_SEED = Number(process.env['IDX_SEED'] ?? 1875);
const WALKS = Number(process.env['IDX_WALKS'] ?? 600);
const PER_ENV = 30;
const HOLD = '!hold';
const ASK = '!ask';

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Live { driver: FakeDriver; paused: boolean }
interface Internals { live: Map<string, Live>; launching: Map<string, unknown>; resuming: Map<string, unknown>; store: { pendingPermissions(id: string): Array<{ id: string }> } }

class World {
  env: TestEnv = makeTestEnv();
  sessions!: SessionService;
  made: FakeDriver[] = [];
  /** Driver stops that have not finished: how an old process gets to speak late. */
  gates: Array<{ id: string; done: () => void }> = [];
  slowStop = false;
  private readonly deps: Omit<SessionServiceDeps, never>;
  readonly projectId: string;
  private asked = 0;
  /** Requests raised by a process that was no longer the chat's: they are no reason to say a chat needs you. */
  readonly staleAsks = new Set<string>();

  constructor() {
    const env = this.env;
    const secrets = unlockedSecrets(env.deps);
    const profiles = new ProfileService(env.deps, secrets, { home: join(env.root, 'home'), env: {} });
    const projects = new ProjectService(env.deps);
    const attention = new AttentionService(env.deps);
    const make = (kind: 'claude' | 'cursor') => (sessionId: string): FakeDriver => {
      const d = new FakeDriver(sessionId, { kind, autoReply: true, holdPrefix: HOLD, permissionPrefix: ASK, now: env.deps.now });
      d.stop = () => (this.slowStop ? new Promise<void>((done) => { this.gates.push({ id: sessionId, done }); }) : Promise.resolve());
      this.made.push(d);
      return d;
    };
    const drivers: DriverRegistry = { claude: make('claude'), cursor: make('cursor') };
    this.deps = {
      ...env.deps, drivers, projects, profiles, attention, home: join(env.root, 'home'), labelBranch: async () => undefined,
      claudeSessions: { getSessionInfo: async () => undefined, listSessions: async () => [], getSessionMessages: async () => [] } as unknown as NonNullable<SessionServiceDeps['claudeSessions']>,
    };
    this.projectId = projects.create({ path: env.root }).id;
    this.sessions = new SessionService(this.deps);
  }

  get internals(): Internals { return this.sessions as unknown as Internals; }
  releaseStops(): void { for (const g of this.gates.splice(0)) g.done(); }
  nextAskId(): string { return `ask-${++this.asked}`; }

  /** The host dies without a word and a new one starts over the same database. */
  restart(): void {
    this.gates.splice(0);
    this.halt();
    for (const l of this.internals.live.values()) l.driver.events.removeAllListeners();
    this.sessions = new SessionService(this.deps);
    this.staleAsks.clear();
    this.sessions.settleOrphans();
  }

  /** A dead host runs no timers. */
  private halt(): void {
    const s = this.sessions as unknown as { followTimers: Map<string, unknown>; stopFollow(id: string): void; terminalTimers: Map<string, NodeJS.Timeout>; redirectHolds: Map<string, NodeJS.Timeout> };
    for (const id of [...s.followTimers.keys()]) s.stopFollow(id);
    for (const t of [...s.terminalTimers.values(), ...s.redirectHolds.values()]) clearTimeout(t);
  }

  async close(): Promise<void> {
    const done = this.sessions.stopAll();
    for (let i = 0; i < 4; i++) { await settle(); this.releaseStops(); }
    await done;
    this.env.cleanup();
  }
}

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise<void>((r) => { setImmediate(r); });
}

/** A send or a resume may be waiting on a stop that is held open: never wait for those inside a step. */
async function fire(pending: Set<Promise<unknown>>, p: Promise<unknown>): Promise<void> {
  const tracked: Promise<unknown> = p.catch(() => undefined).finally(() => pending.delete(tracked));
  pending.add(tracked);
  await settle();
}

interface Walk { seed: number; log: string[] }

async function walk(world: World, seed: number): Promise<{ broken: string | null; log: string[] }> {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const trace: Walk = { seed, log: [] };
  const terminal = r() < 0.15;
  const kind = terminal ? 'claude' : pick(['claude', 'claude', 'cursor'] as const);
  const session = await world.sessions.create({ projectId: world.projectId, kind });
  const id = session.id;
  const pending = new Set<Promise<unknown>>();
  const old: FakeDriver[] = [];
  /** terminal chats only: what the last signal said. */
  let said: 'working' | 'needs' | 'free' = 'free';
  let tid = '';
  if (terminal) {
    tid = `tab-${id}`;
    await world.sessions.pauseForHandoff(id, tid);
    await settle();
  }

  const current = (): FakeDriver | undefined => world.internals.live.get(id)?.driver;
  const check = (): string | null => {
    const s = world.sessions.get(id);
    const busy = s.status === 'working' || s.status === 'needs_you';
    const over = s.status === 'idle' || s.status === 'done';
    if (terminal) {
      if (busy && said === 'free') return `says ${s.status} but the terminal's last signal was not busy`;
      if (over && said !== 'free') return `says ${s.status} but the terminal is ${said}`;
      return null;
    }
    const entry = world.internals.live.get(id);
    const openTurn = !!entry && !entry.paused && (entry.driver.status === 'working' || entry.driver.status === 'needs_you');
    const openRequest = world.internals.store.pendingPermissions(id).some((p) => !world.staleAsks.has(p.id));
    const starting = world.internals.launching.has(id) || world.internals.resuming.has(id);
    // A chat whose process is still being ended says what it said until that process is gone.
    const ending = world.gates.some((g) => g.id === id);
    if (busy && !openTurn && !openRequest && !starting && !ending) return `says ${s.status} with no open turn and no open request`;
    if (over && openTurn && !starting) return `says ${s.status} while its process has an open turn (${entry!.driver.status})`;
    return null;
  };

  const chatSteps: Array<[number, string, () => Promise<void>]> = [
    [4, 'send hold', () => fire(pending, world.sessions.send(id, { text: `${HOLD} build` }))],
    [3, 'send ask', () => fire(pending, world.sessions.send(id, { text: `${ASK} rm x` }))],
    [2, 'send plain', () => fire(pending, world.sessions.send(id, { text: 'hello' }))],
    [3, 'answer', async () => {
      const p = world.internals.store.pendingPermissions(id)[0];
      if (p) await fire(pending, world.sessions.answerPermission(id, p.id, pick(['allow', 'deny'] as const)));
    }],
    [3, 'stop', () => fire(pending, world.sessions.interrupt(id))],
    [2, 'stop then send', async () => {
      const stopped = world.sessions.interrupt(id);
      await fire(pending, Promise.all([stopped, world.sessions.send(id, { text: `${HOLD} again` })]));
    }],
    [2, 'process dies', async () => { const d = current(); if (d && !world.internals.live.get(id)!.paused) d.crash('boom'); await settle(); }],
    [3, 'stop chat (process slow to end)', async () => {
      const d = current();
      if (d) old.push(d);
      world.slowStop = true;
      await fire(pending, world.sessions.release(id, { force: r() < 0.7 }));
      world.slowStop = false;
    }],
    [5, 'late event from an old process', async () => {
      const d = pick(old.filter((x) => x !== current()));
      if (!d) return;
      const what = pick(['working', 'done', 'idle', 'paused', 'permission', 'failure'] as const);
      trace.log.push(`  late ${what}`);
      if (what === 'paused') d.events.emit('paused', { providerSessionId: 'x' } as never);
      else if (what === 'failure') d.events.emit('failure', { message: 'old process gone' });
      else if (what === 'permission') {
        const askId = world.nextAskId();
        world.staleAsks.add(askId);
        d.requestPermission({ id: askId, tool: 'Bash', input: { command: 'ls' } });
      } else d.setStatus({ status: what });
      await settle();
    }],
    [2, 'old process ends', async () => { world.releaseStops(); await settle(); }],
    [1, 'idle sweep', async () => { world.sessions.sweepWorking(); await settle(); }],
    [1, 'host restart', async () => { world.restart(); pending.clear(); old.length = 0; await settle(); }],
  ];

  const signal = (k: 'working' | 'permission' | 'question' | 'done' | 'seen' | 'interrupted' | 'error'): [number, string, () => Promise<void>] => [2, `signal ${k}`, async () => {
    if (k === 'working') said = 'working';
    else if (k === 'permission' || k === 'question') said = 'needs';
    else if (k !== 'seen' || said === 'needs') said = 'free';
    world.sessions.terminalSignal(tid, k === 'error' ? { kind: 'error', message: 'x' } : { kind: k });
    await settle();
  }];
  const terminalSteps = [signal('working'), signal('permission'), signal('question'), signal('done'), signal('seen'), signal('interrupted'), signal('error'),
    [1, 'host restart', async () => { world.restart(); said = world.sessions.get(id).status === 'needs_you' ? said : 'free'; await settle(); }] as [number, string, () => Promise<void>]];

  const steps = terminal ? terminalSteps : chatSteps;
  const total = steps.reduce((n, s) => n + s[0], 0);
  const length = 5 + Math.floor(r() * 10);
  let broken: string | null = null;
  for (let i = 0; i < length && !broken; i++) {
    let at = r() * total;
    const step = steps.find((s) => (at -= s[0]) < 0)!;
    trace.log.push(step[1]);
    await step[2]();
    broken = check();
  }
  for (let i = 0; i < 4; i++) { world.releaseStops(); await settle(); }
  if (!broken) broken = check();
  await world.sessions.release(id, { force: true }).catch(() => undefined);
  return { broken, log: trace.log };
}

describe('ticket 1875: a chat\'s status under random turns, stops, deaths, late events and restarts', () => {
  const worlds: World[] = [];
  afterAll(async () => { for (const w of worlds) await w.close(); });

  it(`holds the invariant over ${WALKS} seeded walks`, async () => {
    console.log(`turn-state random walk: seed ${BASE_SEED}, ${WALKS} walks`);
    const failures: Array<{ seed: number; broken: string; log: string[] }> = [];
    let world: World | undefined;
    for (let n = 0; n < WALKS; n++) {
      if (n % PER_ENV === 0) { if (world) await world.close(); world = new World(); }
      const seed = BASE_SEED + n;
      const out = await walk(world!, seed);
      if (out.broken) failures.push({ seed, broken: out.broken, log: out.log });
    }
    await world!.close();
    const kinds = new Map<string, number>();
    for (const f of failures) kinds.set(f.broken, (kinds.get(f.broken) ?? 0) + 1);
    if (failures.length > 0) {
      const first = failures[0]!;
      console.log(`${failures.length} of ${WALKS} walks broke:\n${[...kinds].map(([k, v]) => `  ${v} x ${k}`).join('\n')}\nfirst: seed ${first.seed}: ${first.broken}\n  ${first.log.join('\n  ')}`);
    }
    expect(failures.length).toBe(0);
  }, 120_000);
});
