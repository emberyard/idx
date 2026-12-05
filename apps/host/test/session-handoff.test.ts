import { afterEach, describe, expect, it } from 'vitest';
import type { HandoffInfo } from '@idx/protocol/driver';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** FakeDriver plus the ClaudeSessionDriver `pause()` used by the terminal handoff. */
class PausableFake extends FakeDriver {
  pauses = 0;
  async pause(): Promise<HandoffInfo> {
    this.pauses++;
    const info: HandoffInfo = { providerSessionId: this.providerSessionId ?? '', command: 'claude', args: [], cwd: this.started?.cwd ?? '' };
    this.events.emit('paused', info);
    return info;
  }
}

let env: TestEnv;
let sessions: SessionService;
afterEach(async () => { await sessions.stopAll(); env.cleanup(); });

function setup(): { made: PausableFake[]; projectId: string } {
  env = makeTestEnv();
  const made: PausableFake[] = [];
  const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
  const projects = new ProjectService(env.deps);
  const attention = new AttentionService(env.deps);
  sessions = new SessionService({
    ...env.deps, projects, profiles, attention,
    drivers: { claude: (id) => { const d = new PausableFake(id, { now: env.deps.now }); made.push(d); return d; } },
  });
  return { made, projectId: projects.create({ path: env.root }).id };
}

describe('SessionService.pauseForHandoff: Code Mode (IDX-1540)', () => {
  const fresh = async (labsOn: boolean) => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    const projects = new ProjectService(env.deps);
    const attention = new AttentionService(env.deps);
    const gate = { on: labsOn };
    sessions = new SessionService({
      ...env.deps, projects, profiles, attention, labs: { allows: () => gate.on },
      drivers: { claude: (id) => new PausableFake(id, { now: env.deps.now }) },
    });
    const s = await sessions.create({ projectId: projects.create({ path: env.root }).id, kind: 'claude' });
    const priv = sessions as unknown as { stop(id: string): Promise<void>; update(id: string, p: object): void };
    await priv.stop(s.id);
    priv.update(s.id, { providerSessionId: undefined });
    return { id: s.id, gate };
  };
  it('a new terminal chat with the switch on is marked, and the mark survives the switch going Off', async () => {
    const { id, gate } = await fresh(true);
    expect(await sessions.pauseForHandoff(id)).toMatchObject({ fresh: true, codeMode: true });
    await sessions.returnToChat(id).catch(() => undefined);
    gate.on = false;
    expect(await sessions.pauseForHandoff(id)).toMatchObject({ codeMode: true });
  });
  it('with the switch Off a new terminal chat is not marked', async () => {
    const { id } = await fresh(false);
    expect(await sessions.pauseForHandoff(id)).not.toHaveProperty('codeMode');
  });
});

describe('SessionService.pauseForHandoff', () => {
  it('pauses the live Claude driver and returns its provider session and cwd', async () => {
    const { made, projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    const t = await sessions.pauseForHandoff(s.id);
    expect(made[0]?.pauses).toBe(1);
    expect(t).toEqual({ providerSessionId: `fake-${s.id}`, cwd: env.root, profileId: 'personal', permissionMode: 'ask' });
    expect(sessions.get(s.id).status).toBe('idle');
    await sessions.pauseForHandoff(s.id);
    expect(made[0]?.pauses).toBe(1); // already paused: no second pause, still hands off
  });

  it('ticket 1661: a resumed terminal starts on the model IDX moved the chat to (never silently on the CLI default, which may be the capped model)', async () => {
    const { projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.setModel(s.id, 'opus');
    expect(await sessions.pauseForHandoff(s.id)).toMatchObject({ providerSessionId: `fake-${s.id}`, model: 'opus' });
    const d = await sessions.create({ projectId, kind: 'claude' });
    await sessions.setModel(d.id, 'default');
    expect(await sessions.pauseForHandoff(d.id)).not.toHaveProperty('model');
  });

  it('IDX-1665: a stored model IDX did not change (the person used /model in the terminal) is not forced on a resume', async () => {
    const { projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    (sessions as unknown as { update(id: string, p: object): void }).update(s.id, { model: 'fable' });
    expect(await sessions.pauseForHandoff(s.id)).not.toHaveProperty('model');
    await sessions.setModel(s.id, 'opus');
    expect(await sessions.pauseForHandoff(s.id)).toMatchObject({ model: 'opus' });
  });

  it('a paused session comes back to chat through returnToChat() (IDX-77: resume is refused while handed off)', async () => {
    const { made, projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.pauseForHandoff(s.id);
    await expect(sessions.resume(s.id)).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await sessions.returnToChat(s.id);
    expect(made).toHaveLength(1);
    expect(made[0]?.calls.map((c) => c.method)).toContain('start');
  });

  it('refuses shell sessions', async () => {
    setup();
    env.deps.db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) SELECT 'x1', id, 'gemini', 'shell', 'S', 'idle', 1, 1, 1 FROM projects").run();
    await expect(sessions.pauseForHandoff('x1')).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
  });

  it('IDX-38: hands a Gemini chat to `gemini --resume` (needs its provider session first)', async () => {
    setup();
    env.deps.db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) SELECT 'g1', id, 'gemini', 'gemini', 'G', 'idle', 1, 1, 1 FROM projects").run();
    await expect(sessions.pauseForHandoff('g1')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    env.deps.db.prepare("UPDATE sessions SET provider_session_id = 'gemini:0e8b714c-9727-4e29-aab7-a45a93f9b6e0' WHERE id = 'g1'").run();
    await expect(sessions.pauseForHandoff('g1')).resolves.toMatchObject({ kind: 'gemini', providerSessionId: 'gemini:0e8b714c-9727-4e29-aab7-a45a93f9b6e0' });
  });
});
