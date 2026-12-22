import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { idxPathsFromRoot } from '@idx/protocol/config';
import { describe, expect, it } from 'vitest';
import type { DriverRegistry } from '@idx/protocol/driver';
import type { HostDeps } from '../src/context.js';
import { openDatabase } from '../src/db/database.js';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { unlockedSecrets } from './helpers.js';

/**
 * ticket 1874: a message on its way has one identity (the sender's clientId) and one stored record. Seeded random sequences over the real
 * session service with fake drivers: after every step each message is EXACTLY ONCE one of read by the agent, waiting, or back with the person,
 * and one clientId never starts two turns. Replay a failure with IDX_RECORD_SEED=<seed>.
 */
const SEQUENCES = 300;
const STEPS = 10;

/** One migrated database, copied for every sequence (migrating 300 times would be most of the run). */
let template: Buffer | undefined;
function makeEnv(): { deps: HostDeps; root: string; cleanup: () => void } {
  if (!template) { const first = openDatabase(':memory:'); template = first.serialize(); first.close(); }
  const db = new Database(template);
  db.pragma('foreign_keys = ON');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-test-')));
  const paths = idxPathsFromRoot(root);
  mkdirSync(paths.sandboxes, { recursive: true });
  return { deps: { db, paths, now: () => 1_000, broadcast: () => undefined, log: () => undefined }, root, cleanup: () => { db.close(); rmSync(root, { recursive: true, force: true }); } };
}

type Svc = SessionService & {
  takeReturned(id?: string, opts?: { keep?: boolean; from?: number }): Array<{ sessionId: string; messages: Array<{ id: string; text: string }> }>;
  confirmReturned?(ids: string[], from?: number): void;
  clientClosed?(from: number): void;
  recordsSettled?(): Promise<void>;
};

interface Msg { text: string; clientId: string; sid: string; box: boolean; sender: boolean }

const rng = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const tick = () => new Promise<void>((r) => { setImmediate(r); });

async function run(seed: number): Promise<void> {
  const rand = rng(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
  const env = makeEnv();
  const fail = { launch: false, hang: false, send: false };
  const turns = new Map<string, Set<string>>();
  let drivers: FakeDriver[] = [];
  const make = (kind: 'claude' | 'gemini') => (sessionId: string): FakeDriver => {
    const d = new FakeDriver(sessionId, { kind, autoReply: true, holdPrefix: 'hold ', now: env.deps.now });
    const send = d.send.bind(d);
    d.send = async (input) => {
      await tick();
      if (fail.hang) return new Promise<never>(() => undefined);
      if (fail.send) { fail.send = false; throw new Error('the agent refused it'); }
      return send(input);
    };
    // A turn: the agent READ the words (a user message that is not merely queued in it). Waiting in its queue is not a turn.
    d.events.on('message', (msg) => {
      if (msg.role !== 'user' || msg.queued) return;
      for (const p of msg.parts) if (p.type === 'text') { const read = turns.get(p.text) ?? new Set<string>(); turns.set(p.text, read.add(msg.id)); }
    });
    const start = d.start.bind(d);
    const resume = d.resume.bind(d);
    const launch = async (): Promise<void> => {
      await tick();
      if (fail.hang) await new Promise<never>(() => undefined);
      if (fail.launch) { fail.launch = false; throw new Error('launch failed'); }
    };
    d.start = async (o) => { await launch(); await start(o); };
    d.resume = async (o) => { await launch(); await resume(o); };
    drivers.push(d);
    return d;
  };
  const registry: DriverRegistry = { claude: make('claude'), gemini: make('gemini') };
  const secrets = unlockedSecrets(env.deps);
  const profiles = new ProfileService(env.deps, secrets, { home: `${env.root}/home`, env: {} });
  const projects = new ProjectService(env.deps);
  const boot = (): Svc => new SessionService({ ...env.deps, drivers: registry, projects, profiles, attention: new AttentionService(env.deps), labelBranch: async () => undefined,
    claudeSessions: { listSessions: async () => [], getSessionInfo: async () => undefined, getSessionMessages: async () => [] } }) as Svc;
  let svc = boot();
  const projectId = projects.create({ path: env.root }).id;
  const sids = [(await svc.create({ projectId, kind: 'claude' })).id, (await svc.create({ projectId, kind: 'gemini' })).id];
  const msgs: Msg[] = [];
  const trace: string[] = [];
  let n = 0;
  let nextWindow = 1;

  const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await tick(); await svc.recordsSettled?.(); for (let i = 0; i < 4; i++) await tick(); };
  const fresh = (sid: string): Msg => {
    const m: Msg = { text: `${rand() < 0.3 ? 'hold ' : ''}msg-${++n}.`, clientId: randomUUID(), sid, box: false, sender: false };
    msgs.push(m);
    return m;
  };
  /** One `session.send` as a window makes it; a rejection leaves the text with the sender. */
  const send = (m: Msg, from?: number): Promise<void> => {
    svc.expectPerson(m.sid);
    const input = { text: m.text, clientId: m.clientId };
    return (svc.send as (id: string, i: typeof input, o?: { from?: number }) => Promise<unknown>).call(svc, m.sid, input, from === undefined ? undefined : { from })
      .then(() => { m.sender = false; }, () => { m.sender = true; });
  };
  /** A window that takes what came back: it writes it into its box, then (unless it vanishes) confirms. */
  const take = (vanish: boolean, windows: number): void => {
    const taken: string[][] = [];
    for (let w = 0; w < windows; w++) {
      const from = nextWindow++;
      const groups = svc.takeReturned(undefined, { keep: true, from });
      const rows = groups.flatMap((g) => g.messages);
      taken.push(rows.map((r) => r.text));
      if (vanish) { svc.clientClosed?.(from); continue; }
      for (const r of rows) for (const m of msgs) if (m.text === r.text) m.box = true;
      svc.confirmReturned?.(rows.map((r) => r.id), from);
    }
    if (!vanish && windows === 2) expect(taken[0]!.filter((t) => taken[1]!.includes(t)), 'two windows restored the same message').toEqual([]);
  };

  const count = (sql: string, ...args: unknown[]): number => (env.deps.db.prepare(sql).get(...args) as { n: number }).n;
  const check = (): void => {
    for (const m of msgs) {
      const stored = count("SELECT COUNT(*) AS n FROM messages WHERE session_id = ? AND role = 'user' AND instr(parts, ?) > 0", m.sid, `"text":"${m.text}"`);
      const waiting = count("SELECT COUNT(*) AS n FROM outbox WHERE session_id = ? AND text = ? AND state = 'queued'", m.sid, m.text);
      const returned = count("SELECT COUNT(*) AS n FROM outbox WHERE session_id = ? AND text = ? AND state = 'returned'", m.sid, m.text);
      const inFlight = count("SELECT COUNT(*) AS n FROM outbox WHERE session_id = ? AND text = ? AND state NOT IN ('queued','returned')", m.sid, m.text);
      const where = { read: stored, waiting, returned, box: m.box ? 1 : 0, sender: m.sender ? 1 : 0, inFlight };
      expect({ text: m.text, total: stored + waiting + returned + where.box + where.sender + inFlight, inFlight }, `${m.text} ${JSON.stringify(where)}`).toEqual({ text: m.text, total: 1, inFlight: 0 });
      expect(turns.get(m.text)?.size ?? 0, `${m.text}: turns for one clientId`).toBeLessThanOrEqual(1);
    }
  };
  const restart = async (): Promise<void> => {
    drivers = [];
    svc = boot();
    svc.settleOrphans();
    await settle();
  };
  const driverFor = (sid: string): FakeDriver | undefined => [...drivers].reverse().find((d) => d.sessionId === sid);

  try {
    for (let step = 0; step < STEPS; step++) {
      const sid = pick(sids);
      const roll = rand();
      const op = roll < 0.24 ? 'send' : roll < 0.34 ? 'again' : roll < 0.39 ? 'double' : roll < 0.46 ? 'stop' : roll < 0.53 ? 'finish' : roll < 0.59 ? 'die'
        : roll < 0.65 ? 'launchFails' : roll < 0.71 ? 'hostDies' : roll < 0.75 ? 'restart' : roll < 0.84 ? 'take' : roll < 0.88 ? 'vanish' : roll < 0.92 ? 'twoWindows' : roll < 0.96 ? 'senderGone' : 'agentRefuses';
      trace.push(`${op}:${sid === sids[0] ? 'claude' : 'gemini'}`);
      if (op === 'send') await send(fresh(sid));
      else if (op === 'again' && msgs.length > 0) await send(pick(msgs));
      else if (op === 'double') { const m = fresh(sid); await Promise.all([send(m), send(m)]); }
      else if (op === 'stop') await svc.interrupt(sid);
      else if (op === 'finish') await driverFor(sid)?.interrupt();
      else if (op === 'die') driverFor(sid)?.crash('the agent stopped');
      else if (op === 'launchFails') { await svc.release(sid, { force: true }); fail.launch = true; await send(fresh(sid)); fail.launch = false; }
      else if (op === 'hostDies') {
        fail.hang = true;
        if (rand() < 0.5) await svc.release(sid, { force: true });
        const m = fresh(sid);
        void send(m);
        await settle();
        fail.hang = false;
        m.sender = false; // the window that sent it dies with the host: the host's record is all there is
        await restart();
      } else if (op === 'restart') await restart();
      else if (op === 'take') take(false, 1);
      else if (op === 'vanish') take(true, 1);
      else if (op === 'twoWindows') take(false, 2);
      else if (op === 'senderGone') {
        await svc.release(sid, { force: true });
        fail.launch = true;
        const from = nextWindow++;
        const m = fresh(sid);
        const flying = send(m, from);
        svc.clientClosed?.(from);
        await flying;
        fail.launch = false;
        m.sender = false; // that window is gone: it holds nothing
      } else if (op === 'agentRefuses') { fail.send = true; await send(fresh(sid)); fail.send = false; }
      await settle();
      check();
    }
  } catch (err) {
    throw new Error(`seed ${seed} (IDX_RECORD_SEED=${seed}), steps ${trace.join(' ')}\n${err instanceof Error ? err.message : String(err)}`);
  } finally {
    fail.hang = false;
    await svc.stopAll();
    env.cleanup();
  }
}

describe('ticket 1874: one identity and one record per message', () => {
  it('each message is exactly once read, waiting or back with the person, and never runs twice', async () => {
    const one = process.env.IDX_RECORD_SEED;
    const base = one !== undefined ? Number(one) : Math.floor(Math.random() * 1e9);
    process.stdout.write(`message-record seed ${base}\n`);
    for (let i = 0; i < (one !== undefined ? 1 : SEQUENCES); i++) await run(base + i);
  }, 60_000);
});
