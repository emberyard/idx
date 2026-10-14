import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_HOOKS } from '@idx/protocol/config';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { ClaudeHookServer, HookSignals, hookSettings, parseHookBody, type ClaudeHookEvent, type HookSignal } from '../src/terminal/claude-hooks.js';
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
    s.input('t1');
    s.input('t1');
    ev('Stop');
    ev('Stop');
    s.input('t1');
    expect(out.map(([, x]) => x.kind)).toEqual(['question', 'seen', 'done', 'seen']);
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
    expect(attention.list()).toEqual([]);
    sessions.terminalSignal('term-1', { kind: 'session', providerSessionId: 'after-clear', source: 'clear' });
    expect(sessions.get(s.id).providerSessionId).toBe('after-clear');
    sessions.terminalSignal('other-tab', { kind: 'permission' }); // holds no chat: ignored
    expect(attention.list()).toEqual([]);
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
