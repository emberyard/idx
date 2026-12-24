import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAT_SYNC, CHAT_TERMINAL, GROK_CLI, WORKING_WATCHDOG } from '@idx/protocol/config';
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
  const mk = (kind: 'grok' | 'cursor') => (id: string) => { const d = new FakeDriver(id, { now: env.deps.now, kind, holdPrefix: '!hold' }); made.push(d); return d; };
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
  it('a chat nobody has said anything in is a terminal-first chat (ticket 476): it opens fresh, not as a resume', async () => {
    const { projectId } = setup();
    env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('c1', ?, ?, ?, 'C', 'idle', 1, 1, 1)`).run(projectId, profileId, kind);
    // Cursor needs an included model to start on, and has none listed here: it says so instead of starting a billed one.
    if (kind === 'cursor') await expect(sessions.pauseForHandoff('c1')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    else expect(await sessions.pauseForHandoff('c1')).toMatchObject({ kind: 'grok', fresh: true });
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

describe('ticket 476: a fresh Grok / Cursor terminal chat', () => {
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  const os = require('node:os') as typeof import('node:os');
  const { createHash } = require('node:crypto') as typeof import('node:crypto');
  let home: string;
  const saved = { grok: process.env.GROK_HOME, cursor: process.env.CURSOR_CONFIG_DIR };
  afterEach(() => { process.env.GROK_HOME = saved.grok; process.env.CURSOR_CONFIG_DIR = saved.cursor; if (saved.grok === undefined) delete process.env.GROK_HOME; if (saved.cursor === undefined) delete process.env.CURSOR_CONFIG_DIR; });
  const mkHome = () => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'idx-476-')); process.env.GROK_HOME = path.join(home, 'grok'); process.env.CURSOR_CONFIG_DIR = path.join(home, 'cursor'); };
  const GUID = '0a1b2c3d-0000-4000-8000-00000000000a';

  it('Grok: IDX picks the id, the target is fresh, and once Grok has stored it the next open resumes it', async () => {
    mkHome();
    const { projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'grok', profileId: 'grok', permissionMode: 'plan', deferStart: true });
    expect(s.providerSessionId).toBeUndefined();
    const t = await sessions.pauseForHandoff(s.id, 'term-1');
    expect(t).toMatchObject({ kind: 'grok', fresh: true, cliPath: PATHS.grok, permissionMode: 'plan', env: expect.objectContaining({ GROK_TELEMETRY_ENABLED: '0', GROK_CLAUDE_MCPS_ENABLED: '0' }) });
    expect(t.providerSessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(sessions.get(s.id).providerSessionId).toBe(t.providerSessionId);
    // The CLI stored it: reopening (after a restart) resumes that conversation.
    fs.mkdirSync(path.join(home, 'grok', 'sessions', '-enc-cwd-', t.providerSessionId), { recursive: true });
    await sessions.returnToChat(s.id);
    const again = await sessions.pauseForHandoff(s.id, 'term-2');
    expect(again).toMatchObject({ providerSessionId: t.providerSessionId });
    expect(again.fresh).toBeUndefined();
  });

  it('Grok: a terminal that never stored its conversation leaves no id the chat could not load', async () => {
    mkHome();
    const { projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'grok', profileId: 'grok', deferStart: true });
    await sessions.pauseForHandoff(s.id, 'term-1');
    await sessions.returnToChat(s.id);
    expect(sessions.get(s.id).providerSessionId).toBeUndefined();
  });

  it('Cursor: starts on an included model of the account, then learns the new chat id from the folder NAMES', async () => {
    mkHome();
    const { projectId } = setup();
    (sessions as unknown as { deps: Record<string, unknown> }).deps.accountModels = async () => [{ id: 'gpt-x-high', name: 'GPT X' }, { id: 'composer-2.5', name: 'Composer 2.5' }];
    const s = await sessions.create({ projectId, kind: 'cursor', profileId: 'cursor', deferStart: true });
    const t = await sessions.pauseForHandoff(s.id, 'term-1');
    expect(t).toMatchObject({ kind: 'cursor', fresh: true, providerSessionId: '', cursorModel: 'composer-2.5' });
    const dir = path.join(home, 'cursor', 'chats', createHash('md5').update(env.root).digest('hex'), GUID);
    fs.mkdirSync(dir, { recursive: true });
    await vi.waitFor(() => expect(sessions.get(s.id).providerSessionId).toBe(GUID), { timeout: 5000 });
  });

  it('IDX-515: a Cursor account with no remembered list asks `cursor-agent models`, starts on its included model, and never needs an ACP chat first', async () => {
    mkHome();
    const { projectId } = setup();
    const asked: string[] = [];
    Object.assign((sessions as unknown as { deps: Record<string, unknown> }).deps, {
      accountModels: async () => [],
      cursorModels: async (p: string) => { asked.push(p); return [{ id: 'gpt-5.2', name: 'GPT-5.2' }, { id: 'composer-2.5', name: 'Composer 2.5' }]; },
    });
    const s = await sessions.create({ projectId, kind: 'cursor', profileId: 'cursor', deferStart: true });
    expect(await sessions.pauseForHandoff(s.id, 'term-1')).toMatchObject({ kind: 'cursor', fresh: true, cursorModel: 'composer-2.5' });
    expect(asked).toEqual(['cursor']);
  });

  it('IDX-515: the 2026.10.22 option-suffixed ids are classified by name, and the full id reaches --model', async () => {
    mkHome();
    const { projectId } = setup();
    (sessions as unknown as { deps: Record<string, unknown> }).deps.accountModels = async () => [{ id: 'default[]', name: 'Auto' }, { id: 'gpt-5.5[context=272k,reasoning=medium,fast=false]', name: 'gpt-5.5' }, { id: 'composer-2.5[fast=true]', name: 'composer-2.5' }];
    const s = await sessions.create({ projectId, kind: 'cursor', profileId: 'cursor', deferStart: true });
    expect(await sessions.pauseForHandoff(s.id, 'term-1')).toMatchObject({ cursorModel: 'composer-2.5[fast=true]' });
  });

  it('IDX-515: no included model is never a dead end: the message lists what Cursor does list, billed marked; an empty list names the way out', async () => {
    mkHome();
    const { projectId } = setup();
    const deps = (sessions as unknown as { deps: Record<string, unknown> }).deps;
    deps.accountModels = async () => [{ id: 'gpt-5.2', name: 'GPT-5.2' }, { id: 'claude-sonnet-5-5[context=300k]', name: 'claude-sonnet-5-5' }];
    const a = await sessions.create({ projectId, kind: 'cursor', profileId: 'cursor', deferStart: true });
    await expect(sessions.pauseForHandoff(a.id, 'term-1')).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: expect.stringContaining('gpt-5.2 (billed), claude-sonnet-5-5 (billed)') });
    deps.accountModels = async () => [];
    deps.cursorModels = async () => [];
    const b = await sessions.create({ projectId, kind: 'cursor', profileId: 'cursor', deferStart: true });
    await expect(sessions.pauseForHandoff(b.id, 'term-2')).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: expect.stringContaining('cursor-agent models') });
  });

  it('Cursor: never starts a billed model on its own (a billed-only account is refused; the chat\'s own pick is kept)', async () => {
    mkHome();
    const { projectId } = setup();
    (sessions as unknown as { deps: Record<string, unknown> }).deps.accountModels = async () => [{ id: 'gpt-x-high', name: 'GPT X' }, { id: 'default', name: 'Auto' }];
    const a = await sessions.create({ projectId, kind: 'cursor', profileId: 'cursor', deferStart: true });
    await expect(sessions.pauseForHandoff(a.id, 'term-1')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    const b = await sessions.create({ projectId, kind: 'cursor', profileId: 'cursor', deferStart: true, model: 'composer-9' });
    expect((await sessions.pauseForHandoff(b.id, 'term-2')).cursorModel).toBe('composer-9');
  });
});

describe('ticket 499: Grok effort and model on the chat and in the terminal', () => {
  it('a new Grok chat keeps only the effort, starts the CLI with it, and a change reaches the running driver', async () => {
    const { made, projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'grok', profileId: 'grok', chatOptions: { effort: 'low', fastMode: true, outputStyle: 'Learning' } });
    expect(s.chatOptions).toEqual({ effort: 'low' });
    expect((made[0]!.calls.find((c) => c.method === 'start')?.args[0] as { chatOptions?: unknown }).chatOptions).toEqual({ effort: 'low' });
    const b = await sessions.setChatOptions(s.id, { effort: 'xhigh' });
    expect(b.chatOptions).toEqual({ effort: 'xhigh' });
    expect(made[0]!.calls.filter((c) => c.method === 'setChatOptions').map((c) => c.args[0])).toEqual([{ effort: 'xhigh' }]);
    await expect(sessions.setChatOptions(s.id, { fastMode: true })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect((await sessions.setChatOptions(s.id, { effort: null })).chatOptions).toBeUndefined();
  });

  it('a fresh Grok terminal chat starts on the chat\'s model and effort; Auto adds no model flag', async () => {
    const { projectId } = setup();
    const a = await sessions.create({ projectId, kind: 'grok', profileId: 'grok', deferStart: true, model: 'grok-x', chatOptions: { effort: 'medium' } });
    expect(await sessions.pauseForHandoff(a.id, 'term-1')).toMatchObject({ kind: 'grok', fresh: true, model: 'grok-x', effort: 'medium' });
    const b = await sessions.create({ projectId, kind: 'grok', profileId: 'grok', deferStart: true, model: 'auto' });
    const t = await sessions.pauseForHandoff(b.id, 'term-2');
    expect(t).not.toHaveProperty('model');
    expect(t).not.toHaveProperty('effort');
  });
});

describe('IDX-561: a chat cannot stay Working with nothing running a turn', () => {
  it('coming back from a terminal that last looked busy leaves the chat idle, not Working', async () => {
    const { projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'grok', profileId: 'grok' });
    await sessions.send(s.id, { text: 'hi' });
    await sessions.pauseForHandoff(s.id, 'term-1');
    sessions.terminalActivity('term-1', 'working');
    expect(sessions.get(s.id).status).toBe('working'); // the terminal's output (/context-window)
    await sessions.returnToChat(s.id, { terminalClosed: true });
    expect(sessions.get(s.id).status).not.toBe('working');
  });

  it('Stop with no process behind a Working chat ends it as idle; a chat a terminal holds is left alone', async () => {
    const { made, projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'grok', profileId: 'grok' });
    await sessions.send(s.id, { text: 'hi' });
    await sessions.pauseForHandoff(s.id, 'term-1');
    sessions.terminalActivity('term-1', 'working');
    await sessions.interrupt(s.id);
    expect(sessions.get(s.id).status).toBe('working'); // the terminal is still running its turn
    await sessions.returnToChat(s.id, { terminalClosed: true });
    // Working again with the process stopped (a lost end): Stop must not do nothing.
    env.deps.db.prepare("UPDATE sessions SET status = 'working' WHERE id = ?").run(s.id);
    await sessions.interrupt(s.id);
    expect(sessions.get(s.id).status).toBe('idle');
  });

  it('Stop on a CLI that never ends the turn stops its process after the grace; the chat is idle and the next message resumes it', async () => {
    vi.useFakeTimers();
    try {
      const { made, projectId } = setup();
      const s = await sessions.create({ projectId, kind: 'grok', profileId: 'grok' });
      await sessions.send(s.id, { text: '!hold' });
      expect(sessions.get(s.id).status).toBe('working');
      made[0]!.interrupt = async () => undefined; // a wedged CLI: the cancel changes nothing
      await sessions.interrupt(s.id);
      expect(sessions.get(s.id).status).toBe('working');
      await vi.advanceTimersByTimeAsync(WORKING_WATCHDOG.stopGraceMs + 100);
      expect(sessions.get(s.id).status).toBe('idle');
      expect(made[0]!.calls.map((c) => c.method)).toContain('stop');
      await sessions.send(s.id, { text: '!hold again' });
      expect(sessions.get(s.id).status).toBe('working');
    } finally { vi.useRealTimers(); }
  });

  it('the sweep settles a Working chat only after the grace, and only when its process is not running a turn', async () => {
    const { projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'grok', profileId: 'grok' });
    await sessions.send(s.id, { text: '!hold' });
    expect(sessions.sweepWorking()).toEqual([]); // a real running turn: left alone
    env.tick(WORKING_WATCHDOG.idleGraceMs + 1);
    expect(sessions.sweepWorking()).toEqual([]); // the driver says Working
    await sessions.release(s.id, { force: true });
    env.deps.db.prepare("UPDATE sessions SET status = 'working' WHERE id = ?").run(s.id); // the end was lost
    expect(sessions.sweepWorking()).toEqual([]); // first sight: the grace starts now
    env.tick(WORKING_WATCHDOG.idleGraceMs - 5);
    expect(sessions.sweepWorking()).toEqual([]);
    env.tick(10);
    expect(sessions.sweepWorking()).toEqual([s.id]);
    expect(sessions.get(s.id).status).toBe('error'); // ticket 1921: a lost end with no finished reply is said, not hidden
    expect(sessions.messages(s.id).messages.flatMap((m) => m.parts)).toContainEqual(expect.objectContaining({ type: 'notice', title: WORKING_WATCHDOG.cutOff }));
  });
});
