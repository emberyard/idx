import { afterEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { KEEP_AWAKE, INTERRUPT, LIMIT_CARD } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { LimitResume, Session } from '@idx/protocol/schemas';
import { migrations } from '../src/db/database.js';
import { LimitResumeService } from '../src/sessions/resume-at-reset.js';
import { makeTestEnv, sessionFixture, type TestEnv } from './helpers.js';

const R = LIMIT_CARD.resume;
const HOUR = 3_600_000;

describe('migration v58 (IDX-897)', () => {
  it('adds limit_resumes and nothing else', () => {
    const db = new Database(':memory:');
    for (let v = 0; v < 57; v++) db.exec(migrations[v]!);
    const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>).map((t) => t.name);
    const before = tables();
    db.exec(migrations[57]!);
    expect(tables().filter((t) => !before.includes(t))).toEqual(['limit_resumes']);
    db.close();
  });
});

describe('continue at the limit reset (ticket 800, IDX-897)', () => {
  let env: TestEnv;
  afterEach(() => env.cleanup());

  /** A service on a real database. `restart()` drops the service and makes a new one on the same database, as a host restart does. */
  function make(over: { auto?: boolean; sessions?: Partial<Session>[]; approvals?: number; gone?: (s: { kind: string }) => boolean } = {}) {
    env = makeTestEnv();
    const chats = new Map((over.sessions ?? [{}]).map((o) => { const s = sessionFixture(o); return [s.id, s]; }));
    const send = vi.fn(async (_id: string, _text: string) => ({ messageId: 'm' }));
    const heard: LimitResume[][] = [];
    let approvals = over.approvals ?? 0;
    let auto = over.auto ?? true;
    const build = () => new LimitResumeService({
      db: env.deps.db, now: env.deps.now, log: () => undefined,
      session: (id) => chats.get(id), pendingApprovals: (id) => (id === 's1' ? approvals : 0), send, autoOn: () => auto,
      ...(over.gone ? { agentGone: over.gone } : {}),
      changed: (items) => heard.push(items),
    });
    let svc = build();
    return {
      get svc() { return svc; }, send, heard, chats,
      restart() { svc.stop(); svc = build(); svc.start(); },
      setApprovals(n: number) { approvals = n; },
      setAuto(v: boolean) { auto = v; },
      hit(id = 's1', resetsAt?: number, text?: string) { svc.limitHit(id, { resetsAt, ts: env.deps.now(), text }); },
      at(ms: number) { return env.deps.now() + ms; },
      advance(ms: number) { env.tick(ms); return svc.tick(); },
    };
  }

  it('a limit hit stores the wait (reset, account, agent, line) and sends Continue once, a grace after the reset', () => {
    const h = make();
    const reset = h.at(HOUR);
    h.hit('s1', reset);
    expect(h.svc.list()).toEqual([expect.objectContaining({ sessionId: 's1', profileId: 'personal', kind: 'claude', at: reset, state: 'waiting', source: 'auto', tries: 0 })]);
    expect(h.advance(HOUR)).toEqual([]);
    expect(h.advance(R.graceMs)).toEqual(['s1']);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send).toHaveBeenCalledWith('s1', INTERRUPT.continuePrompt);
    expect(h.svc.list()[0]).toMatchObject({ state: 'sent', tries: 1 });
    // More checks, later: still one message, and the sent row clears once nothing hit the limit again.
    h.advance(R.checkMs);
    h.advance(R.freshMs + 1);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.svc.list()).toEqual([]);
    expect(h.heard.length).toBeGreaterThan(0);
  });

  it('survives a restart: the wait is re-armed at start and sent once, never twice across restarts', () => {
    const h = make();
    const reset = h.at(2 * HOUR);
    h.hit('s1', reset);
    h.restart();
    expect(h.svc.list()).toEqual([expect.objectContaining({ sessionId: 's1', at: reset, state: 'waiting' })]);
    env.tick(2 * HOUR + R.graceMs);
    h.restart(); // start() checks at once: the reset passed while the app was closed
    expect(h.send).toHaveBeenCalledTimes(1);
    h.restart();
    h.restart();
    h.svc.tick();
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  // Ticket 1384: the agent was uninstalled while the chat waited for its reset. Nothing is sent; the row stops with one plain reason.
  it('a chat whose agent is not installed any more is not woken at the reset, and says why', () => {
    const h = make({ sessions: [{ id: 's1', kind: 'codex' as never }], gone: (s) => s.kind === 'codex' });
    h.hit('s1', h.at(HOUR));
    expect(h.advance(HOUR + R.graceMs)).toEqual([]);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.svc.list()[0]).toMatchObject({ state: 'stopped', reason: LIMIT_CARD.copy.stopped.agentGone });
  });

  it('a reset that passed while the Mac slept continues on the next check after wake; long overdue stops with a reason', () => {
    const h = make({ sessions: [{}, { id: 's2' }] });
    h.hit('s1', h.at(HOUR));
    h.hit('s2', h.at(HOUR));
    // asleep: no checks ran; on wake the interval fires once, 3 hours late
    expect(h.advance(4 * HOUR)).toEqual(['s1', 's2']);
    // the app was closed and is opened long after the reset: it does not continue by itself
    const g = make();
    g.hit('s1', g.at(HOUR));
    env.tick(HOUR + R.maxOverdueMs + 1);
    g.restart();
    expect(g.send).not.toHaveBeenCalled();
    expect(g.svc.list()[0]).toMatchObject({ state: 'stopped', reason: LIMIT_CARD.copy.stopped.overdue });
  });

  it('ticket 1914: a reset days away is slept through and sent at the first check after wake', () => {
    const h = make();
    h.hit('s1', h.at(72 * HOUR));
    expect(h.svc.list()[0]!.at - env.deps.now()).toBeGreaterThan(KEEP_AWAKE.maxWaitMs);
    expect(h.advance(120 * HOUR)).toEqual(['s1']);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('the limit hit again: waits for the new reset, up to the cap, then stops and says why', () => {
    const h = make();
    h.hit('s1', h.at(HOUR));
    for (let i = 1; i <= R.maxTries; i++) {
      h.advance(HOUR + R.graceMs);
      expect(h.send).toHaveBeenCalledTimes(i);
      h.hit('s1', h.at(HOUR)); // the continue came back with the limit again, and a new reset
    }
    expect(h.svc.list()[0]).toMatchObject({ state: 'stopped', tries: R.maxTries, reason: LIMIT_CARD.copy.stopped.tries(R.maxTries) });
    h.advance(2 * HOUR);
    expect(h.send).toHaveBeenCalledTimes(R.maxTries);
  });

  it('the limit hit again with no reset time stops (no guessing)', () => {
    const h = make();
    h.hit('s1', h.at(HOUR));
    h.advance(HOUR + R.graceMs);
    h.hit('s1', undefined);
    expect(h.svc.list()[0]).toMatchObject({ state: 'stopped', reason: LIMIT_CARD.copy.stopped.noTime('Claude') });
  });

  it('Cancel removes the wait; nothing is sent', () => {
    const h = make();
    h.hit('s1', h.at(HOUR));
    h.svc.clear('s1');
    h.advance(2 * HOUR);
    expect(h.send).not.toHaveBeenCalled();
    expect(h.svc.list()).toEqual([]);
  });

  it('the person sending (a turn starts) ends the wait; the host’s own continue is kept', () => {
    const h = make();
    h.hit('s1', h.at(HOUR));
    h.svc.turnStarted('s1');
    expect(h.svc.list()).toEqual([]);
    h.hit('s1', h.at(HOUR));
    h.advance(HOUR + R.graceMs);
    h.svc.turnStarted('s1');
    expect(h.svc.list()[0]).toMatchObject({ state: 'sent' });
  });

  it('never continues a chat that waits for an approval, a chat on another account now, or one that is working', () => {
    const h = make({ sessions: [{}, { id: 's2' }, { id: 's3' }] });
    for (const id of ['s1', 's2', 's3']) h.hit(id, h.at(HOUR));
    h.setApprovals(1);
    h.chats.set('s2', { ...h.chats.get('s2')!, profileId: 'work' });
    h.chats.set('s3', { ...h.chats.get('s3')!, status: 'working' });
    h.advance(HOUR + R.graceMs);
    expect(h.send).not.toHaveBeenCalled();
    const by = Object.fromEntries(h.svc.list().map((x) => [x.sessionId, x]));
    expect(by.s1).toMatchObject({ state: 'stopped', reason: LIMIT_CARD.copy.stopped.approval });
    expect(by.s2).toMatchObject({ state: 'stopped', reason: LIMIT_CARD.copy.stopped.moved });
    expect(by.s3).toBeUndefined();
  });

  it('arms by itself only when the setting is on, in every mode; the person’s tick works too', () => {
    const h = make({ auto: false, sessions: [{}, { id: 'b', permissionMode: 'bypass' }, { id: 'a', permissionMode: 'auto' }] });
    h.hit('s1', h.at(HOUR));
    expect(h.svc.list()).toEqual([]);
    h.setAuto(true);
    h.hit('b', h.at(HOUR));
    h.hit('a', h.at(HOUR));
    expect(h.svc.list().map((x) => x.sessionId).sort()).toEqual(['a', 'b']);
    expect(h.svc.arm('b', h.at(HOUR))).toMatchObject({ sessionId: 'b', state: 'waiting', source: 'you' });
    h.advance(HOUR + R.graceMs);
    expect(h.send).toHaveBeenCalledWith('b', INTERRUPT.continuePrompt);
  });

  it('an old limit notice (read back from history) arms nothing; a refused prompt is the line sent', () => {
    const h = make();
    h.svc.limitHit('s1', { resetsAt: h.at(HOUR), ts: env.deps.now() - R.freshMs - 1 });
    expect(h.svc.list()).toEqual([]);
    h.hit('s1', h.at(HOUR), 'fix the tests');
    h.advance(HOUR + R.graceMs);
    expect(h.send).toHaveBeenCalledWith('s1', 'fix the tests');
  });

  it('refuses a time in the past, too far ahead, a chat that is gone, or past the cap', () => {
    const h = make({ sessions: Array.from({ length: R.maxPending + 1 }, (_, i) => ({ id: `s${i}` })) });
    expect(() => h.svc.arm('s0', env.deps.now())).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
    expect(() => h.svc.arm('s0', h.at(R.maxAheadMs + 1))).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
    expect(() => h.svc.arm('gone', h.at(HOUR))).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
    for (let i = 0; i < R.maxPending; i++) h.svc.arm(`s${i}`, h.at(HOUR));
    expect(() => h.svc.arm(`s${R.maxPending}`, h.at(HOUR))).toThrow(expect.objectContaining({ code: RpcErrorCode.Conflict }));
    expect(() => h.svc.arm('s0', h.at(2 * HOUR))).not.toThrow();
  });

  it('a failed send stops with a reason and is not tried again', async () => {
    const h = make();
    h.send.mockRejectedValueOnce(new Error('gone'));
    h.hit('s1', h.at(HOUR));
    h.advance(HOUR + R.graceMs);
    await vi.waitFor(() => expect(h.svc.list()[0]).toMatchObject({ state: 'stopped', reason: LIMIT_CARD.copy.stopped.sendFailed }));
    h.advance(HOUR);
    expect(h.send).toHaveBeenCalledTimes(1);
  });

  it('archiving the chat removes its wait', () => {
    const h = make();
    h.hit('s1', h.at(HOUR));
    h.svc.forget('s1');
    expect(h.svc.list()).toEqual([]);
  });
});
