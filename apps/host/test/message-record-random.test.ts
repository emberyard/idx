import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { idxPathsFromRoot, SENDING } from '@idx/protocol/config';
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
const STEPS = 14;

/** One migrated database, copied for every sequence (migrating 300 times would be most of the run). */
let template: Buffer | undefined;
function makeEnv(): { deps: HostDeps; root: string; cleanup: () => void } {
  if (!template) { const first = openDatabase(':memory:'); template = first.serialize(); first.close(); }
  const db = new Database(template);
  db.pragma('foreign_keys = ON');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'idx-test-')));
  const paths = idxPathsFromRoot(root);
  mkdirSync(paths.sandboxes, { recursive: true });
  let clock = 1_000;
  return { deps: { db, paths, now: () => (clock += 10), broadcast: () => undefined, log: () => undefined }, root, cleanup: () => { db.close(); rmSync(root, { recursive: true, force: true }); } };
}

interface Msg { text: string; clientId: string; sid: string; removed: boolean; sender: boolean; box: boolean; seq: number; hostDied?: boolean }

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

async function run(seed: number): Promise<Map<string, number>> {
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
  const boot = (): SessionService => new SessionService({ ...env.deps, drivers: registry, projects, profiles, attention: new AttentionService(env.deps), labelBranch: async () => undefined,
    // The host always has one: a limit notice is what pauses the waiting messages.
    limitResume: { limitHit: () => undefined, turnStarted: () => undefined, forget: () => undefined, list: () => [] },
    claudeSessions: { listSessions: async () => [], getSessionInfo: async () => undefined, getSessionMessages: async () => [] } });
  let svc = boot();
  const projectId = projects.create({ path: env.root }).id;
  const sids = [(await svc.create({ projectId, kind: 'claude' })).id, (await svc.create({ projectId, kind: 'gemini' })).id];
  const msgs: Msg[] = [];
  const trace: string[] = [];
  let n = 0;
  let nextWindow = 1;
  let seq = 0;
  const reached = new Map<string, number>(); // text -> how many ops of each kind ran (for the summary)

  const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await tick(); await svc.recordsSettled?.(); for (let i = 0; i < 4; i++) await tick(); };
  const fresh = (sid: string): Msg => {
    const m: Msg = { text: `${rand() < 0.3 ? 'hold ' : ''}msg-${++n}.`, clientId: randomUUID(), sid, removed: false, sender: false, box: false, seq: ++seq };
    msgs.push(m);
    return m;
  };
  /** One `session.send` as a window makes it; a rejection leaves the text with the sender. */
  const send = (m: Msg, from?: number, delivery?: 'redirect'): Promise<void> => {
    svc.expectPerson(m.sid);
    return svc.send(m.sid, { text: m.text, clientId: m.clientId, ...(delivery ? { delivery } : {}) }, from === undefined ? undefined : { from })
      .then(() => { m.sender = false; }, () => { m.sender = true; });
  };
  const count = (sql: string, ...args: unknown[]): number => (env.deps.db.prepare(sql).get(...args) as { n: number }).n;
  const pausedOf = (sid: string): Msg[] => (env.deps.db.prepare("SELECT text FROM outbox WHERE session_id = ? AND state = 'returned' ORDER BY created_at, rowid").all(sid) as Array<{ text: string }>).map((r) => msgs.find((m) => m.text === r.text)!);
  const rowOf = (m: Msg): { id: string } | undefined => env.deps.db.prepare("SELECT id FROM outbox WHERE session_id = ? AND text = ? AND state = 'returned'").get(m.sid, m.text) as { id: string } | undefined;
  const resume = (m: Msg): Promise<unknown> => { svc.expectPerson(m.sid); return svc.send(m.sid, { text: m.text, clientId: m.clientId, resume: true }).catch(() => undefined); };
  /** After several were resumed in order: the ones that went come first, the ones still paused keep their order behind them. */
  const orderHeld = (before: Msg[]): void => {
    const state = before.map((m) => (rowOf(m) ? 'P' : 'S')).join('');
    expect(state, `order of ${before.map((m) => m.text).join(' ')}`).toMatch(/^S*P*$/);
  };

  const check = (): void => {
    for (const m of msgs) {
      const read = count("SELECT COUNT(*) AS n FROM messages WHERE session_id = ? AND role = 'user' AND instr(parts, ?) > 0", m.sid, `"text":"${m.text}"`);
      const waiting = count("SELECT COUNT(*) AS n FROM outbox WHERE session_id = ? AND text = ? AND state = 'queued'", m.sid, m.text);
      const paused = count("SELECT COUNT(*) AS n FROM outbox WHERE session_id = ? AND text = ? AND state = 'returned'", m.sid, m.text);
      const inFlight = count("SELECT COUNT(*) AS n FROM outbox WHERE session_id = ? AND text = ? AND state NOT IN ('queued','returned')", m.sid, m.text);
      const where = { read, waiting, paused, removed: m.removed ? 1 : 0, sender: m.sender ? 1 : 0, inFlight };
      expect({ text: m.text, total: read + waiting + paused + where.removed + where.sender + inFlight, inFlight }, `${m.text} ${JSON.stringify(where)}`).toEqual({ text: m.text, total: 1, inFlight: 0 });
      expect(turns.get(m.text)?.size ?? 0, `${m.text}: turns for one clientId`).toBeLessThanOrEqual(1);
    }
    // What every window reads is the host's record: each paused message is one row of the chat, in order.
    for (const sid of sids) {
      const shown = svc.messages(sid, { limit: 500 }).messages.filter((x) => x.paused).map((x) => x.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(''));
      expect(shown).toEqual(pausedOf(sid).map((m) => m.text));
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
      const ops = ['send', 'send', 'send', 'send', 'again', 'double', 'redirect', 'stop', 'stop', 'finish', 'die', 'launchFails', 'hostDies', 'restart', 'senderGone', 'agentRefuses', 'limit', 'reset', 'resume', 'resume', 'twoWindows', 'resumeAll', 'edit', 'remove', 'undo'] as const;
      const op = pick(ops);
      trace.push(`${op}:${sid === sids[0] ? 'claude' : 'gemini'}`);
      reached.set(op, (reached.get(op) ?? 0) + 1);
      const paused = pausedOf(sid);
      if (op === 'send') await send(fresh(sid));
      else if (op === 'again' && msgs.length > 0) {
        const m = pick(msgs);
        // A repeat of an id that is paused or removed sends nothing. ticket 1915: except one the dead host never handed to an agent.
        const wasPaused = rowOf(m) !== undefined;
        const before = turns.get(m.text)?.size ?? 0;
        if (!m.sender) {
          await send(m, nextWindow++);
          if ((wasPaused && !m.hostDied) || m.removed) expect(turns.get(m.text)?.size ?? 0, `${m.text} sent by a repeat`).toBe(before);
          if (m.removed) m.sender = false;
        } else await send(m);
      } else if (op === 'double') { const m = fresh(sid); await Promise.all([send(m), send(m)]); }
      else if (op === 'redirect') await send(fresh(sid), undefined, 'redirect').then(() => { const m = msgs.at(-1)!; m.sender = m.sender && rowOf(m) === undefined; });
      else if (op === 'stop') await svc.takeQueued(sid, 'stop');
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
        m.hostDied = true;
        await restart();
      } else if (op === 'restart') await restart();
      else if (op === 'senderGone') {
        await svc.release(sid, { force: true });
        fail.launch = true;
        const from = nextWindow++;
        const m = fresh(sid);
        const flying = send(m, from);
        svc.clientClosed(from);
        await flying;
        fail.launch = false;
        m.sender = false; // that window is gone: it holds nothing
      } else if (op === 'agentRefuses') { fail.send = true; await send(fresh(sid)); fail.send = false; }
      else if (op === 'limit') {
        const busy = fresh(sid);
        busy.text = `hold ${busy.text}`;
        await send(busy);
        await send(fresh(sid));
        await settle();
        const d = driverFor(sid);
        d?.events.emit('message', { id: randomUUID(), sessionId: sid, role: 'system', ts: env.deps.now(), parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached', tone: 'error', limitStatus: 'rejected' }] });
      } else if (op === 'reset') {
        const before = paused.filter((m) => (env.deps.db.prepare("SELECT reason FROM outbox WHERE text = ? AND session_id = ?").get(m.text, sid) as { reason: string }).reason === SENDING.returned.limit);
        await send(fresh(sid)); // the continue line at the reset
        await svc.resumeLimitPaused(sid);
        await settle();
        orderHeld(before);
        // Only what paused at the limit goes by itself.
        for (const m of paused) if (!before.includes(m)) expect(rowOf(m), `${m.text} resumed by itself`).toBeDefined();
      } else if (op === 'resume' && paused.length > 0) await resume(pick(paused));
      else if (op === 'twoWindows' && paused.length > 0) { const m = pick(paused); await Promise.all([resume(m), resume(m)]); }
      else if (op === 'resumeAll' && paused.length > 0) {
        for (const m of paused) { await resume(m); await settle(); if (rowOf(m)) break; }
        orderHeld(paused);
      } else if ((op === 'edit' || op === 'remove') && paused.length > 0) {
        const m = pick(paused);
        const { id } = rowOf(m)!;
        const [a, b] = await Promise.all([svc.cancelQueued(sid, id), svc.cancelQueued(sid, id)]);
        expect([a.cancelled, b.cancelled].filter(Boolean)).toHaveLength(1);
        m.removed = true;
        await resume(m); // a window that had not heard yet presses Resume
        if (op === 'edit') m.box = true;
      } else if (op === 'undo') {
        const m = msgs.find((x) => x.removed && !x.box && x.sid === sid);
        const id = m ? (env.deps.db.prepare('SELECT message_id AS id FROM sent_ids WHERE session_id = ? AND client_id = ?').get(sid, m.clientId) as { id: string } | undefined)?.id : undefined;
        if (m && id && svc.restorePaused(sid, id).restored) m.removed = false;
      }
      await settle();
      check();
    }
    return reached;
  } catch (err) {
    throw new Error(`seed ${seed} (IDX_RECORD_SEED=${seed}), steps ${trace.join(' ')}\n${err instanceof Error ? err.message : String(err)}`);
  } finally {
    fail.hang = false;
    await svc.stopAll();
    env.cleanup();
  }
}

describe('ticket 1874: one identity and one record per message', () => {
  it('each message is exactly once read, waiting, paused or removed by the person; order holds; nothing runs twice', async () => {
    const one = process.env.IDX_RECORD_SEED;
    const base = one !== undefined ? Number(one) : Math.floor(Math.random() * 1e9);
    process.stdout.write(`message-record seed ${base}\n`);
    for (let i = 0; i < (one !== undefined ? 1 : SEQUENCES); i++) await run(base + i);
  }, 120_000);
});
