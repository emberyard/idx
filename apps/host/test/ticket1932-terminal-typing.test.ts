import { afterEach, describe, expect, it, vi } from 'vitest';
import { RESTART_RESUME } from '@idx/protocol';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { AttentionService } from '../src/attention/attention-service.js';
import { SessionService } from '../src/sessions/session-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

let env: TestEnv;
let sessions: SessionService;
let writes: string[];
let bare: boolean;
afterEach(async () => { vi.useRealTimers(); await sessions.stopAll(); env.cleanup(); });

const phone = { text: 'from the phone', via: 'phone' as const };
const up = (providerSessionId: string): void => sessions.terminalSignal('t1', { kind: 'session', providerSessionId, source: 'resume' });

async function handedOff(): Promise<{ id: string; projectId: string }> {
  env = makeTestEnv(); writes = []; bare = false;
  const projects = new ProjectService(env.deps);
  sessions = new SessionService({
    ...env.deps, projects, profiles: new ProfileService(env.deps, unlockedSecrets(env.deps)), attention: new AttentionService(env.deps), home: env.root,
    claudeSessions: { listSessions: (async () => []) as never, getSessionInfo: (async () => undefined) as never, getSessionMessages: (async () => []) as never },
    drivers: { claude: (id) => new FakeDriver(id, { now: env.deps.now }) },
  });
  sessions.setHandoffTerminals({
    close: () => undefined, has: () => true, write: (_id, d) => { writes.push(d); }, writeAgent: (_id, d) => { writes.push(d); },
    atShellPrompt: async () => bare, restoredPending: () => false, rerun: async () => undefined, listen: () => () => undefined,
  });
  const projectId = projects.create({ path: env.root }).id;
  const s = await sessions.create({ projectId, kind: 'claude', deferStart: true });
  await sessions.pauseForHandoff(s.id, 't1');
  up(sessions.get(s.id).providerSessionId ?? 'p1');
  return { id: s.id, projectId };
}

describe('ticket 1932: what may be typed into a Claude terminal tab', () => {
  it('nothing is typed into a bare shell', async () => {
    const { id } = await handedOff();
    bare = true;
    await sessions.send(id, phone);
    expect(writes).toEqual([]);
  });

  it('nothing is typed while the tab is on another chat\'s conversation; it goes once the tab is back', async () => {
    const { id, projectId } = await handedOff();
    const own = sessions.get(id).providerSessionId!;
    const other = await sessions.create({ projectId, kind: 'claude', deferStart: true });
    env.deps.db.prepare("UPDATE sessions SET provider_session_id = 'theirs' WHERE id = ?").run(other.id);
    up('theirs');
    await sessions.send(id, phone);
    sessions.terminalSignal('t1', { kind: 'done' });
    await new Promise((r) => setTimeout(r, 20));
    expect(writes).toEqual([]);
    up(own);
    await vi.waitFor(() => expect(writes.at(-1)).toBe('\r'));
    expect(writes).toHaveLength(2);
  });

  it('the restart note and a held phone message are never typed together', async () => {
    const { id } = await handedOff();
    const own = sessions.get(id).providerSessionId!;
    sessions.terminalSignal('t1', { kind: 'working' });
    await sessions.send(id, phone); // held
    env.deps.db.prepare("UPDATE sessions SET status = 'idle', restart_interrupt = ? WHERE id = ?").run(JSON.stringify({ at: 0, was: 'working' }), id);
    vi.useFakeTimers();
    const going = sessions.continueAfterRestart(id);
    up(own); // the same signal the phone message waits for
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.terminalTypeDelayMs * 10);
    await going;
    expect(writes.join('')).not.toContain('from the phone');
    expect(writes.filter((w) => w === '\r')).toHaveLength(1);
    sessions.terminalSignal('t1', { kind: 'done' }); // the note's turn ended
    await vi.advanceTimersByTimeAsync(RESTART_RESUME.terminalTypeDelayMs * 10);
    expect(writes.join('')).toContain('from the phone');
  });
});
