import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_TERMINAL } from '@idx/protocol/config';
import { INCIDENTS, errorClassOf, incidentCode } from '@idx/protocol/config-incidents';
import type { HandoffInfo } from '@idx/protocol/driver';
import { AttentionService } from '../src/attention/attention-service.js';
import { IncidentService } from '../src/incidents/incident-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';
import { migrate } from '../src/db/database.js';

let env: TestEnv | undefined;
let sessions: SessionService | undefined;
afterEach(async () => { vi.useRealTimers(); await sessions?.stopAll(); sessions = undefined; env?.cleanup(); env = undefined; });

function service(tracking: boolean | undefined = undefined, nowMs = { v: 1_000_000 }) {
  env = makeTestEnv();
  const log = vi.fn();
  const svc = new IncidentService({ db: env.deps.db, now: () => nowMs.v, settings: { get: () => ({ usageTracking: tracking }) } as never, appVersion: '9.9.9', root: env.root, log });
  return { svc, nowMs, log };
}

describe('IDX-1846 incident record', () => {
  it('has its table from the migration', () => {
    const { svc } = service();
    expect(svc.list()).toEqual({ on: true, total: 0, incidents: [] });
    migrate(env!.deps.db); // already current: nothing to do
  });

  it('records every kind with its code, ids and app version', () => {
    const { svc } = service();
    for (const kind of INCIDENTS.kinds) svc.record(kind, `code.${kind}`, { sessionId: 's1', projectId: 'p1' });
    const r = svc.list({ limit: 50 });
    expect(r.total).toBe(INCIDENTS.kinds.length);
    expect(r.incidents.map((i) => i.kind).sort()).toEqual([...INCIDENTS.kinds].sort());
    expect(r.incidents[0]).toMatchObject({ count: 1, appVersion: '9.9.9', sessionId: 's1', projectId: 'p1', firstTs: 1_000_000, lastTs: 1_000_000 });
    expect(svc.list({ kind: 'send-failed' }).incidents.map((i) => i.code)).toEqual(['code.send-failed']);
  });

  it('counts a repeat inside the window on one row and starts a new row after it', () => {
    const { svc, nowMs } = service();
    svc.record('terminal-start-timeout', 'silent', { sessionId: 's1' });
    nowMs.v += 60_000;
    svc.record('terminal-start-timeout', 'silent', { sessionId: 's1' });
    svc.record('terminal-start-timeout', 'silent', { sessionId: 's2' }); // another chat: its own row
    let r = svc.list();
    expect(r.total).toBe(2);
    expect(r.incidents.find((i) => i.sessionId === 's1')).toMatchObject({ count: 2, firstTs: 1_000_000, lastTs: 1_060_000 });
    nowMs.v += INCIDENTS.dedupeWindowMs + 1;
    svc.record('terminal-start-timeout', 'silent', { sessionId: 's1' });
    r = svc.list();
    expect(r.total).toBe(3);
  });

  it('never stores free text: a code that is not a short id becomes unknown', () => {
    const { svc } = service();
    const secret = 'Could not open /Users/rahulsoni/secret project: sk-ant-api03-XYZ';
    svc.record('start-failure', secret);
    svc.record('renderer-error', 'TypeError: x is not a function');
    svc.record('send-failed', 42 as never);
    expect(incidentCode(secret)).toBe('unknown');
    const rows = svc.list().incidents;
    expect(rows.map((i) => i.code).sort()).toEqual(['unknown', 'unknown', 'unknown']);
    const dump = JSON.stringify(env!.deps.db.prepare('SELECT * FROM incidents').all());
    expect(dump).not.toMatch(/rahulsoni|sk-ant|not a function/);
  });

  it('keeps only the newest maxRows rows', () => {
    const { svc, nowMs } = service();
    for (let i = 0; i < INCIDENTS.maxRows + 5; i++) { nowMs.v += INCIDENTS.dedupeWindowMs + 1; svc.record('send-failed', 'failure.unknown', { sessionId: `s${i}` }); }
    expect(svc.list({ limit: 1 }).total).toBe(INCIDENTS.maxRows);
  });

  it('records nothing while usage tracking is off (and says so)', () => {
    const { svc } = service(false);
    svc.record('send-failed', 'failure.unknown');
    expect(svc.list()).toEqual({ on: false, total: 0, incidents: [] });
  });

  it('reads the desktop\'s pending lines (host restart, missed ping, window error), skips bad lines and removes the file', () => {
    const { svc } = service();
    const file = join(env!.root, INCIDENTS.pendingFile);
    writeFileSync(file, `${JSON.stringify({ kind: 'host-restart', code: 'unresponsive', ts: 5, v: '1.2.3' })}\n`);
    appendFileSync(file, `${JSON.stringify({ kind: 'host-missed-ping', code: 'ping-miss', ts: 6, v: '1.2.3' })}\n`);
    appendFileSync(file, `${JSON.stringify({ kind: 'renderer-error', code: 'onerror.TypeError', ts: 7, v: '1.2.3' })}\n`);
    appendFileSync(file, `${JSON.stringify({ kind: 'nonsense', code: 'x', ts: 8 })}\nnot json\n`);
    appendFileSync(file, `${JSON.stringify({ kind: 'host-error', code: 'my password is hunter2', ts: 9 })}\n`);
    expect(svc.drain()).toBe(4);
    expect(existsSync(file)).toBe(false);
    const rows = svc.list().incidents;
    expect(rows.map((i) => [i.kind, i.code, i.appVersion])).toEqual(expect.arrayContaining([['host-restart', 'unresponsive', '1.2.3'], ['host-missed-ping', 'ping-miss', '1.2.3'], ['renderer-error', 'onerror.TypeError', '1.2.3'], ['host-error', 'unknown', '9.9.9']]));
  });

  it('errorClassOf keeps only the class name', () => {
    expect(errorClassOf('TypeError: cannot read /Users/x/y')).toBe('TypeError');
    expect(errorClassOf('boom with my prompt')).toBe('Error');
  });
});

class PausableFake extends FakeDriver {
  async pause(): Promise<HandoffInfo> {
    const info: HandoffInfo = { providerSessionId: this.providerSessionId ?? '', command: 'claude', args: [], cwd: this.started?.cwd ?? '' };
    this.events.emit('paused', info);
    return info;
  }
}

describe('IDX-1846 wired into the session service', () => {
  async function timeout(screens: string[], alive: boolean, ms: number): Promise<{ calls: unknown[][]; sid: string; pid: string }> {
    vi.useFakeTimers();
    env = makeTestEnv();
    const calls: unknown[][] = [];
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    const projects = new ProjectService(env.deps);
    sessions = new SessionService({ ...env.deps, projects, profiles, attention: new AttentionService(env.deps), incident: (...a: unknown[]) => { calls.push(a); }, drivers: { claude: (id: string) => new PausableFake(id, { now: env!.deps.now }) } } as never);
    const project = projects.create({ path: env.root });
    const s = await sessions.create({ projectId: project.id, kind: 'claude' });
    await sessions.pauseForHandoff(s.id, 'term-1');
    let i = 0;
    sessions.setHandoffTerminals({ close: () => undefined, has: () => alive, text: () => screens[Math.min(i++, screens.length - 1)] ?? '' });
    sessions.terminalAgentTyped('term-1');
    await vi.advanceTimersByTimeAsync(ms);
    return { calls, sid: s.id, pid: project.id };
  }
  const A = CHAT_TERMINAL.agentStart;
  const QUOTE = 'Enter my password /Users/x/secret';

  it.each([
    ['silent', [''], true, A.startWaitMs + 1],
    ['quiet', [QUOTE], true, A.startWaitMs + A.extendMs * 3],
    ['closed', [QUOTE], false, A.startWaitMs + 1],
    ['slow-cap', Array.from({ length: 60 }, (_, n) => `${QUOTE} ${n}`), true, A.maxWaitMs + A.extendMs],
  ] as const)('a terminal that never reports is one terminal-start-timeout incident, code %s, never the screen text', async (code, screens, alive, ms) => {
    const r = await timeout([...screens], alive, ms);
    expect(r.calls).toEqual([['terminal-start-timeout', code, { sessionId: r.sid, projectId: r.pid }]]);
    expect(JSON.stringify(r.calls)).not.toMatch(/password|secret/);
  });

  it('a chat failure is a send-failed incident whose code is the failure class, never the message', async () => {
    env = makeTestEnv();
    const calls: unknown[][] = [];
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    const projects = new ProjectService(env.deps);
    const drivers: FakeDriver[] = [];
    sessions = new SessionService({ ...env.deps, projects, profiles, attention: new AttentionService(env.deps), incident: (...a: unknown[]) => { calls.push(a); }, drivers: { claude: (id: string) => { const d = new FakeDriver(id, { now: env!.deps.now }); drivers.push(d); return d; } } } as never);
    const project = projects.create({ path: env.root });
    const s = await sessions.create({ projectId: project.id, kind: 'claude' });
    await sessions.send(s.id, { text: 'hello my private prompt' } as never);
    drivers[0]!.events.emit('failure', { message: 'The CLI is not signed in: /Users/x/secret' } as never);
    const hit = calls.find((c) => c[0] === 'send-failed');
    expect(hit).toBeTruthy();
    expect(hit![1]).toMatch(/^failure\.[a-z-]+$/);
    expect(JSON.stringify(calls)).not.toMatch(/private prompt|secret/);
  });
});
