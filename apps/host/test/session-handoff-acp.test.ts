import { afterEach, describe, expect, it } from 'vitest';
import { CHAT_SYNC, CHAT_TERMINAL, GROK_CLI } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/**
 * IDX-468: a Grok / Cursor chat hands off to its own CLI in a terminal. The one-writer rule: the chat's ACP process is STOPPED before the
 * terminal resumes the session, and the terminal is closed (then the chat resumes on the next send) when the chat comes back.
 */
let env: TestEnv;
let sessions: SessionService;
afterEach(async () => { await sessions.stopAll(); env.cleanup(); });

const PATHS = { grok: '/bin/grok-x', cursor: '/bin/cursor-agent-x' } as const;

function setup(settings: Record<string, unknown> = {}): { made: FakeDriver[]; closed: string[]; projectId: string } {
  env = makeTestEnv();
  const made: FakeDriver[] = [];
  const closed: string[] = [];
  const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
  const projects = new ProjectService(env.deps);
  const attention = new AttentionService(env.deps);
  const mk = (kind: 'grok' | 'cursor') => (id: string) => { const d = new FakeDriver(id, { now: env.deps.now, kind }); made.push(d); return d; };
  sessions = new SessionService({
    ...env.deps, projects, profiles, attention,
    drivers: { grok: mk('grok'), cursor: mk('cursor') },
    grokCli: { ensure: async () => undefined, path: async () => PATHS.grok },
    cursorCli: { ensure: async () => undefined, path: async () => PATHS.cursor },
    settings: { get: () => settings as never },
  });
  sessions.setHandoffTerminals({ close: (id) => { closed.push(id); }, has: () => true });
  return { made, closed, projectId: projects.create({ path: env.root }).id };
}

describe.each([['grok', 'grok'], ['cursor', 'cursor']] as const)('IDX-468: %s chat → terminal and back', (kind, profileId) => {
  it('needs its first reply (a provider session id) before it can be handed off', async () => {
    const { projectId } = setup();
    env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('c1', ?, ?, ?, 'C', 'idle', 1, 1, 1)`).run(projectId, profileId, kind);
    await expect(sessions.pauseForHandoff('c1')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('stops the chat process first (one writer), then returns the CLI target with its own binary and the chat id', async () => {
    const { made, projectId } = setup();
    const s = await sessions.create({ projectId, kind, profileId });
    await sessions.send(s.id, { text: 'hi' });
    expect(made).toHaveLength(1);
    const providerSessionId = sessions.get(s.id).providerSessionId!;
    expect(providerSessionId).toBeTruthy();
    const t = await sessions.pauseForHandoff(s.id, 'term-1');
    expect(made[0]!.calls.map((c) => c.method)).toContain('stop'); // the ACP process is gone before the terminal starts
    expect(t).toMatchObject({ kind, providerSessionId, cwd: env.root, cliPath: PATHS[kind] });
    expect(sessions.get(s.id).handoff?.terminalId).toBe('term-1');
    // While the terminal holds it the chat cannot write.
    await expect(sessions.send(s.id, { text: 'again' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('back to chat: the terminal is closed, the lock clears, and the NEXT send resumes the same conversation', async () => {
    const { made, closed, projectId } = setup();
    const s = await sessions.create({ projectId, kind, profileId });
    await sessions.send(s.id, { text: 'hi' });
    const providerSessionId = sessions.get(s.id).providerSessionId!;
    await sessions.pauseForHandoff(s.id, 'term-1');
    const back = await sessions.returnToChat(s.id);
    expect(closed).toEqual(['term-1']);
    expect(back.handoff).toBeUndefined();
    expect(made).toHaveLength(1); // lazy: nothing starts until the user sends
    await sessions.send(s.id, { text: 'after the terminal' });
    expect(made).toHaveLength(2);
    expect(made[1]!.resumedFrom).toEqual({ providerSessionId, fork: false });
  });

  it('terminal closed by the user: same as Return to chat', async () => {
    const { closed, projectId } = setup();
    const s = await sessions.create({ projectId, kind, profileId });
    await sessions.send(s.id, { text: 'hi' });
    await sessions.pauseForHandoff(s.id, 'term-9');
    sessions.terminalEnded('term-9');
    await new Promise((r) => setTimeout(r, 50));
    expect(sessions.get(s.id).handoff).toBeUndefined();
    expect(closed).toEqual([]); // the tab is already gone: not closed twice
  });

  it('a terminal turn leaves ONE marker saying the turns are not shown here; a quiet terminal leaves none', async () => {
    const { projectId } = setup();
    const s = await sessions.create({ projectId, kind, profileId });
    await sessions.send(s.id, { text: 'hi' });
    await sessions.pauseForHandoff(s.id, 'term-1');
    await sessions.returnToChat(s.id);
    const notes = () => sessions.messages(s.id).messages.flatMap((m) => m.parts).filter((p) => p.type === 'synced');
    expect(notes()).toHaveLength(0);
    await sessions.pauseForHandoff(s.id, 'term-2');
    sessions.terminalActivity('term-2', 'working');
    expect(sessions.get(s.id).status).toBe('working'); // status from the terminal's output (no hooks)
    sessions.terminalActivity('term-2', 'done');
    expect(sessions.get(s.id).status).toBe('done');
    await sessions.returnToChat(s.id);
    const synced = notes();
    expect(synced).toHaveLength(1);
    expect(synced[0]).toMatchObject({ source: 'terminal', count: 0, note: CHAT_SYNC.unseenNote(CHAT_TERMINAL.name[kind]!) });
  });
});

describe('IDX-468: Grok terminal env', () => {
  it('carries the chat process\'s own switches: telemetry off and lean by default', async () => {
    const { projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'grok', profileId: 'grok' });
    await sessions.send(s.id, { text: 'hi' });
    const t = await sessions.pauseForHandoff(s.id);
    expect(t.env).toEqual({ ...GROK_CLI.privacyEnv, ...GROK_CLI.leanEnv });
  });
  it('"Use my Claude Code setup" turns the lean switches off, never the privacy ones', async () => {
    const { projectId } = setup({ grokUseClaudeSetup: true });
    const s = await sessions.create({ projectId, kind: 'grok', profileId: 'grok' });
    await sessions.send(s.id, { text: 'hi' });
    expect((await sessions.pauseForHandoff(s.id)).env).toEqual({ ...GROK_CLI.privacyEnv });
  });
  it('Cursor passes no env', async () => {
    const { projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'cursor', profileId: 'cursor' });
    await sessions.send(s.id, { text: 'hi' });
    expect((await sessions.pauseForHandoff(s.id)).env).toBeUndefined();
  });
});
