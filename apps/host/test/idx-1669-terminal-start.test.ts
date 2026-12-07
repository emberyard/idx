import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandoffInfo } from '@idx/protocol/driver';
import { CHAT_TERMINAL } from '@idx/protocol/config';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

class PausableFake extends FakeDriver {
  async pause(): Promise<HandoffInfo> {
    const info: HandoffInfo = { providerSessionId: this.providerSessionId ?? '', command: 'claude', args: [], cwd: this.started?.cwd ?? '' };
    this.events.emit('paused', info);
    return info;
  }
}

let env: TestEnv;
let sessions: SessionService;
afterEach(async () => { vi.useRealTimers(); await sessions.stopAll(); env.cleanup(); });

async function handedOff(): Promise<string> {
  env = makeTestEnv();
  const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
  const projects = new ProjectService(env.deps);
  const attention = new AttentionService(env.deps);
  sessions = new SessionService({ ...env.deps, projects, profiles, attention, drivers: { claude: (id) => new PausableFake(id, { now: env.deps.now }) } });
  const s = await sessions.create({ projectId: projects.create({ path: env.root }).id, kind: 'claude' });
  await sessions.pauseForHandoff(s.id, 'term-1');
  return s.id;
}

describe('IDX-1669: a Claude terminal chat says it is starting, then started or failed', () => {
  it('typed line = starting; the first hook from that tab = started', async () => {
    const id = await handedOff();
    expect(sessions.get(id).handoff?.agent).toBeUndefined();
    sessions.terminalAgentTyped('term-1');
    expect(sessions.get(id).handoff?.agent).toBe('starting');
    sessions.terminalSignal('term-1', { kind: 'session', providerSessionId: sessions.get(id).providerSessionId!, source: 'resume' } as never);
    expect(sessions.get(id).handoff?.agent).toBe('started');
  });

  it('no report within the wait = failed (the failure screen); a late report still turns it into started', async () => {
    vi.useFakeTimers();
    const id = await handedOff();
    sessions.terminalAgentTyped('term-1');
    await vi.advanceTimersByTimeAsync(CHAT_TERMINAL.agentStart.startWaitMs - 1);
    expect(sessions.get(id).handoff?.agent).toBe('starting');
    await vi.advanceTimersByTimeAsync(2);
    expect(sessions.get(id).handoff?.agent).toBe('failed');
    sessions.terminalSignal('term-1', { kind: 'working' } as never);
    expect(sessions.get(id).handoff?.agent).toBe('started');
  });

  it('a new terminal open (Retry) starts clean, without the old verdict', async () => {
    const id = await handedOff();
    sessions.terminalAgentTyped('term-1');
    await sessions.returnToChat(id, { terminalClosed: true });
    await sessions.pauseForHandoff(id, 'term-2');
    expect(sessions.get(id).handoff?.agent).toBeUndefined();
  });
});
