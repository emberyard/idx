import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_HOOKS } from '@idx/protocol/config';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { transcriptFilePath } from '../src/sessions/transcript-file.js';
import { ClaudeHookServer, HookSignals, hookSettings, isTyping, parseHookBody, type ClaudeHookEvent, type HookSignal } from '../src/terminal/claude-hooks.js';
import { planLaunch } from '../src/terminal/launch-plan.js';
import { writeChunked } from '../src/terminal/terminal-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

describe('IDX-116 hook settings and server', () => {
  let dir: string;
  let server: ClaudeHookServer;
  afterEach(() => { server?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('settings: every needed event posts to the host with the tab id and token from the env (never on a command line)', () => {
    const s = hookSettings('http://127.0.0.1:1/claude-hook') as { hooks: Record<string, Array<{ hooks: Array<Record<string, unknown>> }>> };
    expect(Object.keys(s.hooks)).toEqual([...CLAUDE_HOOKS.events]);
    const h = s.hooks.Notification![0]!.hooks[0]!;
    expect(h).toMatchObject({ type: 'http', url: 'http://127.0.0.1:1/claude-hook', allowedEnvVars: ['IDX_HOOK_TOKEN', 'IDX_TERMINAL_ID'] });
    expect(h.headers).toEqual({ Authorization: 'Bearer $IDX_HOOK_TOKEN', 'X-IDX-Terminal': '$IDX_TERMINAL_ID' });
  });

  it('accepts a post only with the token of the tab it names; writes an owner-only settings file', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-hooks-'));
    const got: ClaudeHookEvent[] = [];
    server = new ClaudeHookServer((e) => got.push(e));
    const file = join(dir, 'claude-hooks.json');
    await server.start(file);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const url = (JSON.parse(readFileSync(file, 'utf8')) as { hooks: { Stop: Array<{ hooks: Array<{ url: string }> }> } }).hooks.Stop[0]!.hooks[0]!.url;
    const tok = server.tokenFor('t1');
    const post = (headers: Record<string, string>, body: unknown) => fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const ev = { hook_event_name: 'Notification', notification_type: 'permission_prompt', session_id: 'abc-1', message: 'Claude needs your permission to use Bash' };
    expect((await post({ authorization: `Bearer ${tok}`, 'x-idx-terminal': 't1' }, ev)).status).toBe(200);
    await post({ authorization: 'Bearer nope', 'x-idx-terminal': 't1' }, ev);
    await post({ authorization: `Bearer ${tok}`, 'x-idx-terminal': 't2' }, ev); // another tab's id
    server.revoke('t1');
    await post({ authorization: `Bearer ${tok}`, 'x-idx-terminal': 't1' }, ev); // tab ended
    await new Promise((r) => setTimeout(r, 30));
    expect(got).toEqual([{ terminalId: 't1', event: 'Notification', sessionId: 'abc-1', notificationType: 'permission_prompt', message: 'Claude needs your permission to use Bash' }]);
  });

  it('parseHookBody drops junk and unsafe ids', () => {
    expect(parseHookBody('t', 'not json')).toBeNull();
    expect(parseHookBody('t', '{}')).toBeNull();
    expect(parseHookBody('t', JSON.stringify({ hook_event_name: 'SessionStart', session_id: '../x', source: 'clear' }))).toEqual({ terminalId: 't', event: 'SessionStart', source: 'clear' });
  });
});

describe('IDX-116 de-spam: HookSignals', () => {
  const run = () => {
    vi.useFakeTimers();
    const out: Array<[string, HookSignal]> = [];
    const s = new HookSignals((id, sig) => out.push([id, sig]), 1500);
    const ev = (event: string, extra: Partial<ClaudeHookEvent> = {}) => s.event({ terminalId: 't1', event, ...extra });
    return { out, s, ev };
  };
  afterEach(() => { vi.useRealTimers(); });

  it('a permission prompt answered within the settle time never needs you; one left open does, once', () => {
    const { out, ev } = run();
    ev('UserPromptSubmit');
    ev('Notification', { notificationType: 'permission_prompt' });
    vi.advanceTimersByTime(800);
    ev('PostToolUse'); // answered at once
    vi.advanceTimersByTime(5000);
    expect(out.map(([, x]) => x.kind)).toEqual(['working']);
    ev('Notification', { notificationType: 'permission_prompt' });
    ev('Notification', { notificationType: 'permission_prompt' }); // repeats while open: nothing more
    vi.advanceTimersByTime(1500);
    expect(out.map(([, x]) => x.kind)).toEqual(['working', 'permission']);
  });

  it('idle prompts and bells never alert; a question does; Stop is done once; typing marks it seen once', () => {
    const { out, s, ev } = run();
    ev('Notification', { notificationType: 'idle_prompt' });
    ev('Notification', { notificationType: 'auth_success' });
    vi.advanceTimersByTime(5000);
    expect(out).toEqual([]);
    ev('Notification', { notificationType: 'elicitation_dialog' });
    vi.advanceTimersByTime(1500);
    s.input('t1', 'y');
    s.input('t1', 'y');
    ev('Stop');
    ev('Stop');
    s.input('t1', 'a');
    expect(out.map(([, x]) => x.kind)).toEqual(['question', 'working', 'done', 'seen']);
  });

  it('IDX-416 PermissionRequest and Elicitation alone make the chat need you; the Notification that follows adds nothing', () => {
    const { out, ev } = run();
    ev('UserPromptSubmit');
    ev('PreToolUse');
    ev('PermissionRequest');
    ev('PreToolUse'); // a parallel tool starting must not cancel the open dialog
    ev('Notification', { notificationType: 'permission_prompt' });
    vi.advanceTimersByTime(1500);
    ev('Notification', { notificationType: 'permission_prompt' }); // late repeat
    vi.advanceTimersByTime(5000);
    expect(out.map(([, x]) => x.kind)).toEqual(['working', 'permission']);
    ev('PostToolUse');
    ev('Elicitation');
    vi.advanceTimersByTime(1500);
    expect(out.map(([, x]) => x.kind)).toEqual(['working', 'permission', 'working', 'question']);
  });

  it('IDX-416 a terminal reply (focus report, cursor/device reply, mouse) is not typing; real typing is', () => {
    expect(['\x1b[I', '\x1b[O', '\x1b[12;40R', '\x1b[?62;4c', '\x1b[<0;10;5M', '\x1b]11;rgb:0000/0000/0000\x07', '\x1b[I\x1b[O'].map(isTyping)).toEqual([false, false, false, false, false, false, false]);
    expect(['a', '\r', '\x1b', '\x03', '\x1b[A', 'ls\r', '\x1b[Ia'].map(isTyping)).toEqual([true, true, true, true, true, true, true]);
    const { out, s, ev } = run();
    ev('Stop');
    s.input('t1', '\x1b[I'); // the window got focus: he has not typed
    s.input('t1', '\x1b[O');
    expect(out.map(([, x]) => x.kind)).toEqual(['done']);
    ev('UserPromptSubmit');
    ev('PermissionRequest');
    vi.advanceTimersByTime(1500);
    s.input('t1', '\x1b[I');
    expect(out.map(([, x]) => x.kind)).toEqual(['done', 'working', 'permission']);
  });

  it('IDX-416 answering a prompt means working again; Esc with no hook after it means interrupted (no Stop is ever sent)', () => {
    const { out, s, ev } = run();
    ev('UserPromptSubmit');
    ev('PermissionRequest');
    vi.advanceTimersByTime(1500);
    s.input('t1', '\r'); // allowed
    expect(out.map(([, x]) => x.kind)).toEqual(['working', 'permission', 'working']);
    s.input('t1', '\x1b'); // Esc while the tool runs
    ev('PostToolUse'); // the tool finished anyway: not interrupted
    vi.advanceTimersByTime(10_000);
    expect(out.map(([, x]) => x.kind)).toEqual(['working', 'permission', 'working']);
    s.input('t1', '\x03');
    vi.advanceTimersByTime(2500);
    expect(out.map(([, x]) => x.kind)).toEqual(['working', 'permission', 'working', 'interrupted']);
    s.input('t1', 'x'); // quiet now: typing sends nothing more
    expect(out).toHaveLength(4);
  });

  it('SessionStart reports the conversation id with its source; StopFailure is an error', () => {
    const { out, ev } = run();
    ev('SessionStart', { sessionId: 'new-id', source: 'clear' });
    ev('StopFailure', { message: 'rate limited' });
    expect(out.map(([, x]) => x)).toEqual([{ kind: 'session', providerSessionId: 'new-id', source: 'clear' }, { kind: 'error', message: 'rate limited' }]);
  });
});

describe('IDX-115/116 chats in a terminal tab', () => {
  let env: TestEnv;
  let sessions: SessionService;
  afterEach(async () => { await sessions.stopAll(); env.cleanup(); });
  const setup = () => {
    env = makeTestEnv();
    const made: FakeDriver[] = [];
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    const projects = new ProjectService(env.deps);
    const attention = new AttentionService(env.deps);
    sessions = new SessionService({
      ...env.deps, projects, profiles, attention,
      claudeSessions: { listSessions: (async () => []) as never, getSessionInfo: (async () => undefined) as never, getSessionMessages: (async () => []) as never },
      drivers: { claude: (id) => { const d = new FakeDriver(id, { now: env.deps.now }); made.push(d); return d; } },
    });
    const live = new Set<string>(['term-1']);
    sessions.setHandoffTerminals({ close: (id) => { live.delete(id); }, has: (id) => live.has(id) });
    return { made, projectId: projects.create({ path: env.root }).id, attention };
  };

  it('deferStart records the chat with no CLI; the terminal starts it under an id IDX picks (`--session-id`)', async () => {
    const { made, projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'claude', deferStart: true });
    expect(made).toHaveLength(0);
    const t = await sessions.pauseForHandoff(s.id, 'term-1');
    expect(t.fresh).toBe(true);
    expect(t.providerSessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(sessions.get(s.id).providerSessionId).toBe(t.providerSessionId);
    expect(sessions.get(s.id).handoff?.terminalId).toBe('term-1');
    const plan = await planLaunch({ terminalId: 'term-1', projectId, cwd: env.root, cols: 80, rows: 24, launch: { type: 'claude-handoff', sessionId: s.id } },
      { pauseChatForHandoff: (id, tid) => sessions.pauseForHandoff(id, tid), claudeSettings: () => '/a b/claude-hooks.json' });
    // Still nothing written under that id: start it again (never `--resume` an empty conversation).
    expect(plan.launchLine).toBe(`command claude --settings '/a b/claude-hooks.json' --session-id ${t.providerSessionId} --permission-mode manual`);
  });

  it('hook signals drive the chat: permission needs you, answering works, done, typing clears; /clear moves the id', async () => {
    const { projectId, attention } = setup();
    const s = await sessions.create({ projectId, kind: 'claude', deferStart: true });
    await sessions.pauseForHandoff(s.id, 'term-1');
    sessions.terminalSignal('term-1', { kind: 'working' });
    expect(sessions.get(s.id).status).toBe('working');
    sessions.terminalSignal('term-1', { kind: 'permission' });
    expect(attention.list()).toMatchObject([{ sessionId: s.id, kind: 'permission' }]);
    sessions.terminalSignal('term-1', { kind: 'working' });
    expect(attention.list()).toEqual([]);
    sessions.terminalSignal('term-1', { kind: 'done' });
    expect(attention.list()).toMatchObject([{ sessionId: s.id, kind: 'done' }]);
    sessions.terminalSignal('term-1', { kind: 'seen' });
    expect(sessions.get(s.id).status).toBe('idle');
    // ticket 1918: typing is not a judgement; the finished reply stays to review.
    expect(attention.list()).toMatchObject([{ sessionId: s.id, kind: 'done' }]);
    sessions.terminalSignal('term-1', { kind: 'session', providerSessionId: 'after-clear', source: 'clear' });
    expect(sessions.get(s.id).providerSessionId).toBe('after-clear');
    sessions.terminalSignal('other-tab', { kind: 'permission' }); // holds no chat: ignored
    expect(attention.list()).toMatchObject([{ sessionId: s.id, kind: 'done' }]); // still only the finished reply
  });

  it('IDX-416 output-derived activity is for hook-less CLIs only: a Claude chat ignores it (its hooks are exact)', async () => {
    const { projectId } = setup();
    const s = await sessions.create({ projectId, kind: 'claude', deferStart: true });
    await sessions.pauseForHandoff(s.id, 'term-1');
    sessions.terminalActivity('term-1', 'working');
    sessions.terminalActivity('term-1', 'done');
    expect(sessions.get(s.id).status).toBe('idle');
  });

  it('IDX-416 an interrupted turn (Esc, no Stop) leaves working or needs-you for idle; a finished chat stays finished', async () => {
    const { projectId, attention } = setup();
    const s = await sessions.create({ projectId, kind: 'claude', deferStart: true });
    await sessions.pauseForHandoff(s.id, 'term-1');
    sessions.terminalSignal('term-1', { kind: 'working' });
    sessions.terminalSignal('term-1', { kind: 'interrupted' });
    expect(sessions.get(s.id).status).toBe('idle');
    sessions.terminalSignal('term-1', { kind: 'permission' });
    sessions.terminalSignal('term-1', { kind: 'interrupted' });
    expect(sessions.get(s.id).status).toBe('idle');
    expect(attention.list()).toEqual([]);
    sessions.terminalSignal('term-1', { kind: 'done' });
    sessions.terminalSignal('term-1', { kind: 'interrupted' });
    expect(sessions.get(s.id).status).toBe('done');
  });
});

describe('IDX-115 large paste', () => {
  it('slices a big write in order and never splits a surrogate pair', () => {
    const writes: string[] = [];
    const big = 'a'.repeat(9) + '😀' + 'b'.repeat(20);
    writeChunked({ write: (d) => writes.push(d) }, big, 10);
    expect(writes.join('')).toBe(big);
    expect(writes.every((w) => w.length <= 10)).toBe(true);
    expect(writes[0]).toBe('a'.repeat(9));
    writeChunked({ write: (d) => writes.push(d) }, 'small', 10);
    expect(writes.at(-1)).toBe('small');
  });
});

describe('IDX-1652 a Claude terminal chat continues on another Claude account', () => {
  let env: TestEnv;
  let sessions: SessionService;
  afterEach(async () => { await sessions.stopAll(); env.cleanup(); });
  const setup = async () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    const projects = new ProjectService(env.deps);
    sessions = new SessionService({
      ...env.deps, projects, profiles, attention: new AttentionService(env.deps),
      claudeSessions: { listSessions: (async () => []) as never, getSessionInfo: (async () => undefined) as never, getSessionMessages: (async () => []) as never },
      drivers: { claude: (id) => new FakeDriver(id, { now: env.deps.now }) },
    });
    const relaunch = vi.fn(async (_id: string) => true);
    sessions.setHandoffTerminals({ close: () => undefined, has: (id) => id === 'term-1', relaunch });
    const a = await profiles.create('claude-subscription', 'First');
    const b = await profiles.create('claude-subscription', 'Second');
    const projectId = projects.create({ path: env.root }).id;
    const s = await sessions.create({ projectId, kind: 'claude', deferStart: true });
    await sessions.setAccount(s.id, a.id);
    const t = await sessions.pauseForHandoff(s.id, 'term-1');
    const dir = async (id: string) => (await profiles.resolveLaunch(id)).env.CLAUDE_CONFIG_DIR!;
    return { s, a, b, relaunch, id: t.providerSessionId, dirA: await dir(a.id), dirB: await dir(b.id) };
  };

  it('sets the account, copies the conversation file into the new account folder, and relaunches the same tab once', async () => {
    const { s, a, b, relaunch, id, dirA, dirB } = await setup();
    const src = transcriptFilePath(dirA, env.root, id);
    mkdirSync(dirname(src), { recursive: true });
    writeFileSync(src, '{"type":"user","message":{"content":"hi"}}\n');
    expect(sessions.get(s.id).profileId).toBe(a.id);
    await sessions.setAccount(s.id, b.id);
    expect(sessions.get(s.id).profileId).toBe(b.id);
    expect(sessions.get(s.id).providerSessionId).toBe(id); // the same conversation id
    expect(relaunch).toHaveBeenCalledTimes(1);
    expect(relaunch).toHaveBeenCalledWith('term-1');
    expect(readFileSync(transcriptFilePath(dirB, env.root, id), 'utf8')).toContain('"hi"');
    expect(existsSync(src)).toBe(true); // copied, never moved
  });

  it.each(['../x', 'a/b', 'x\0y', '..'])('IDX-1675: a conversation id that is not a plain id (%j) is refused before any folder or file is made', async (bad) => {
    const { s, a, b, relaunch, dirB } = await setup();
    env.deps.db.prepare('UPDATE sessions SET provider_session_id = ? WHERE id = ?').run(bad, s.id);
    await expect(sessions.setAccount(s.id, b.id)).rejects.toThrow(/conversation id looks wrong/);
    expect(sessions.get(s.id).profileId).toBe(a.id);
    expect(relaunch).not.toHaveBeenCalled();
    expect(existsSync(join(dirB, 'projects'))).toBe(false);
  });

  it('is refused while a turn runs: nothing changes, nothing is relaunched', async () => {
    const { s, a, b, relaunch } = await setup();
    sessions.terminalSignal('term-1', { kind: 'working' });
    await expect(sessions.setAccount(s.id, b.id)).rejects.toThrow(/finished this reply/);
    expect(sessions.get(s.id).profileId).toBe(a.id);
    expect(relaunch).not.toHaveBeenCalled();
  });
});
