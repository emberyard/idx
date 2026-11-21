import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { methods } from '@idx/protocol/schemas';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { RpcServer } from '@idx/protocol/rpc/server';
import { registerCoreHandlers } from '../src/router.js';
import { ClaudeCliService } from '../src/claude/cli-service.js';
import { GeminiCliService } from '../src/gemini/gemini-cli-service.js';
import { GrokCliService } from '../src/grok/grok-cli-service.js';
import { SettingsService } from '../src/settings/settings-service.js';
import { WindowService } from '../src/windows/window-service.js';
import { ViewService } from '../src/views/view-service.js';
import { ShellEnvService } from '../src/env/shell-env.js';
import { setCachedLoginShell } from '../src/env/login-shell.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

type AnyHandler = (params: unknown, client: { clientId: number }) => unknown;

function wire(claudeCli: ClaudeCliService = new ClaudeCliService({ setting: () => undefined }), shellEnv?: ShellEnvService, envOpts?: Parameters<typeof makeSessionEnv>[0]) {
  env = makeSessionEnv(envOpts);
  const handlers = new Map<string, AnyHandler>();
  const server = { handle: (m: string, h: AnyHandler) => { handlers.set(m, h); } } as unknown as Pick<RpcServer, 'handle'>;
  registerCoreHandlers(server, { ...env, secrets: env.secrets, windows: new WindowService(env.deps), views: new ViewService(env.deps), settings: new SettingsService(env.deps), claudeCli, geminiCli: new GeminiCliService({ setting: () => undefined }), grokCli: new GrokCliService({ setting: () => undefined }), shellEnv }, { version: '0.0.0-test', now: env.deps.now });
  const call = async (m: string, p: unknown) => handlers.get(m)!(methods[m as keyof typeof methods].params.parse(p), { clientId: 1 });
  return { handlers, call };
}

describe('profile.setEnv and the Antigravity chat view', () => {
  it('refuses to switch the chat view off while a chat of that account waits on an answer, and allows it once answered', async () => {
    const { call } = wire(undefined, undefined, { gemini: true });
    const a = await env.profiles.create('antigravity-google', 'Pro one');
    await call('profile.setEnv', { id: a.id, name: 'IDX_AGY_PERSONAL_CHAT', value: 'on' });
    const chat = await env.sessions.create({ projectId: env.projectId, profileId: a.id, kind: 'gemini', permissionMode: 'ask' });
    env.lastDriver().requestPermission({ id: 'p1', tool: 'Bash', input: { command: 'rm -rf build' } });
    await new Promise((r) => setTimeout(r, 20));
    await expect(call('profile.setEnv', { id: a.id, name: 'IDX_AGY_PERSONAL_CHAT', value: null })).rejects.toThrow(/waiting for you/);
    expect(env.sessions.messages(chat.id).pendingPermissions.map((p) => p.id)).toEqual(['p1']);
    expect(env.profiles.get(a.id).env).toHaveProperty('IDX_AGY_PERSONAL_CHAT');
    await env.sessions.answerPermission(chat.id, 'p1', 'allow');
    await call('profile.setEnv', { id: a.id, name: 'IDX_AGY_PERSONAL_CHAT', value: null });
    expect(env.profiles.get(a.id).env).not.toHaveProperty('IDX_AGY_PERSONAL_CHAT');
  });
});

describe('registerCoreHandlers', () => {
  it('claude.check runs the pre-flight; saving claudePath makes the next lookup use it (IDX-47)', async () => {
    const files = ['/opt/homebrew/bin/claude', '/custom/claude'];
    let settings: SettingsService | undefined;
    const cli = new ClaudeCliService({
      setting: () => settings?.get().claudePath, home: '/Users/me', env: {},
      io: { isExecutable: async (p) => files.includes(p), listDir: async () => [], loginShellPath: async () => ({ path: '', timedOut: false }) },
      run: async (_f, args) => (args[0] === '--version' ? { code: 0, stdout: '2.1.295 (Claude Code)', timedOut: false } : { code: 0, stdout: '{"loggedIn":true}', timedOut: false }),
    });
    const { call } = wire(cli);
    settings = new SettingsService(env.deps);
    expect(await call('claude.check', {})).toMatchObject({ found: true, path: '/opt/homebrew/bin/claude', version: '2.1.295', signedIn: true });
    await call('settings.set', { claudePath: '/custom/claude' });
    expect(await cli.ensure()).toBe('/custom/claude');
    expect(await call('claude.check', { ignoreSetting: true })).toMatchObject({ path: '/opt/homebrew/bin/claude' });
  });

  it('shellEnv.status / shellEnv.refresh: the PATH children get, re-resolved on demand; claude is looked up again', async () => {
    const target: Record<string, string | undefined> = { PATH: '/usr/bin:/bin', SHELL: '/bin/zsh' };
    let loginPath = '/one/bin';
    const shellEnv = new ShellEnvService({ target, probe: async () => ({ env: { PATH: loginPath }, timedOut: false }) });
    const cli = new ClaudeCliService({ setting: () => undefined });
    let invalidated = 0;
    cli.invalidate = () => { invalidated++; };
    const { call } = wire(cli, shellEnv);
    expect(await call('shellEnv.status', {})).toBeNull();
    expect(await call('shellEnv.refresh', {})).toMatchObject({ source: 'login-shell', path: '/one/bin:/usr/bin:/bin' });
    loginPath = '/two/bin';
    const r = await call('shellEnv.refresh', {});
    expect(methods['shellEnv.refresh'].result.parse(r)).toMatchObject({ path: '/two/bin:/usr/bin:/bin' });
    expect(await call('shellEnv.status', {})).toEqual(r);
    expect(invalidated).toBe(2);
    setCachedLoginShell(null);
  });

  it('shellEnv.refresh without a managed env is a clear error; status is null', async () => {
    const { call } = wire();
    expect(await call('shellEnv.status', {})).toBeNull();
    await expect(call('shellEnv.refresh', {})).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });


  it('registers every method except terminal.*, files.*, yantra.*, trust.*, otherFiles.*, permissions.*, draft.*, rollback.*, instructions.*, phone.*, connections.* and the CLI bridge methods mcp.call / mcp.state / mcp.undo (own modules)', () => {
    const { handlers } = wire();
    const expected = Object.keys(methods).filter((m) => !m.startsWith('terminal.') && !m.startsWith('files.') && !m.startsWith('yantra.') && !m.startsWith('trust.') && !m.startsWith('otherFiles.') && !m.startsWith('permissions.') && !m.startsWith('approvals.') && !m.startsWith('db.') && !m.startsWith('rollback.') && !m.startsWith('draft.') && !m.startsWith('phone.') && !m.startsWith('instructions.') && !m.startsWith('connections.') && !m.startsWith('toolbox.') && !['mcp.call', 'mcp.state', 'mcp.undo', 'mcp.memory.decide', 'session.image'].includes(m)).sort();
    expect([...handlers.keys()].sort()).toEqual(expected);
  });

  it('mcp.status reports the MCP servers of a running Claude session, or none (audit Later)', async () => {
    const { call } = wire();
    expect(await call('mcp.status', {})).toEqual({ sessionId: null, servers: [] });
    const a = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(a.id, { text: 'hi' });
    const d = env.lastDriver() as unknown as { mcp: unknown[] };
    d.mcp = [{ name: 'github', status: 'connected', scope: 'user', toolCount: 4 }];
    expect(await call('mcp.status', {})).toEqual({ sessionId: a.id, servers: [{ name: 'github', status: 'connected', scope: 'user', toolCount: 4 }] });
    expect(await call('mcp.status', { sessionId: 'not-running' })).toMatchObject({ sessionId: a.id });
  });

  it('IDX-239: session.cliLoaded asks the running Claude chat (stopped = waiting), lists ACP commands for Gemini and reports nothing else', async () => {
    const { call } = wire(undefined, undefined, { gemini: true, grok: true });
    const a = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(await call('session.cliLoaded', { sessionId: a.id })).toMatchObject({ cli: 'claude', waiting: true, groups: [] });
    await env.sessions.send(a.id, { text: 'hi' });
    const d = env.lastDriver() as unknown as { loadedFixture: unknown };
    d.loadedFixture = { sessionId: a.id, cli: 'claude', takenAt: 1, groups: [{ kind: 'memory', status: 'listed', items: [{ name: 'CLAUDE.md', path: '/nowhere/CLAUDE.md' }] }] };
    const r = await call('session.cliLoaded', { sessionId: a.id });
    expect(methods['session.cliLoaded'].result.parse(r)).toMatchObject({ cli: 'claude', groups: [{ kind: 'memory', items: [{ name: 'CLAUDE.md' }] }] });
    d.loadedFixture = null;
    expect(await call('session.cliLoaded', { sessionId: a.id })).toMatchObject({ waiting: true });
    const g = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    const rg = await call('session.cliLoaded', { sessionId: g.id }) as { cli: string; groups: { kind: string; status: string }[] };
    expect(rg.cli).toBe('grok');
    expect(rg.groups.filter((x) => x.status === 'listed').map((x) => x.kind)).toEqual(['commands']);
    expect(rg.groups.filter((x) => x.kind !== 'commands').every((x) => x.status === 'notReported')).toBe(true);
  });

  it('IDX-537: session.contextMap asks the running Claude chat; a stopped chat says waiting; other CLIs answer their level and start nothing', async () => {
    const { call } = wire(undefined, undefined, { gemini: true, grok: true });
    const a = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(await call('session.contextMap', { sessionId: a.id })).toMatchObject({ cli: 'claude', level: 'breakdown', waiting: true, slices: [] });
    await env.sessions.send(a.id, { text: 'hi' });
    const d = env.lastDriver() as unknown as { contextFixture: unknown };
    d.contextFixture = { sessionId: a.id, cli: 'claude', level: 'breakdown', usedTokens: 10, maxTokens: 100, slices: [{ key: 'messages', tokens: 10 }], takenAt: 1 };
    const r = await call('session.contextMap', { sessionId: a.id });
    expect(methods['session.contextMap'].result.parse(r)).toMatchObject({ level: 'breakdown', slices: [{ key: 'messages', tokens: 10 }] });
    d.contextFixture = null; // the CLI gave nothing usable
    expect(await call('session.contextMap', { sessionId: a.id })).toMatchObject({ waiting: true });
    const g = await env.sessions.create({ projectId: env.projectId, kind: 'grok' });
    expect(await call('session.contextMap', { sessionId: g.id })).toMatchObject({ cli: 'grok', level: 'total', slices: [] });
    const m = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    expect(await call('session.contextMap', { sessionId: m.id })).toMatchObject({ cli: 'gemini', level: 'none' });
  });

  it('ticket 201: mcp.reconnect and mcp.toggle act on a running chat and return the fresh list; a failure comes back with the CLI reason', async () => {
    const { call } = wire();
    const a = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(a.id, { text: 'hi' });
    const d = env.lastDriver() as unknown as { mcp: unknown[]; mcpFail: string | null };
    d.mcp = [{ name: 'figma', status: 'failed', toolCount: 0, error: 'boom' }, { name: 'github', status: 'connected', toolCount: 1 }];
    expect(await call('mcp.reconnect', { sessionId: a.id, name: 'figma' })).toMatchObject({ sessionId: a.id, servers: [{ name: 'figma', status: 'connected' }, { name: 'github' }] });
    expect(await call('mcp.toggle', { sessionId: a.id, name: 'github', enabled: false })).toMatchObject({ servers: [{ name: 'figma' }, { name: 'github', status: 'disabled' }] });
    d.mcpFail = 'Server figma is not responding';
    await expect(call('mcp.reconnect', { sessionId: a.id, name: 'figma' })).rejects.toThrow(/not responding/);
  });

  it('ticket 200: session.moveToBackground reaches the running Claude chat and says whether anything moved', async () => {
    const { call } = wire();
    const a = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(await call('session.moveToBackground', { id: a.id, toolUseId: 'toolu_1' })).toEqual({ moved: true });
    expect(await call('session.moveToBackground', { id: a.id, toolUseId: 'nope' })).toEqual({ moved: false });
    expect(env.lastDriver().calls.filter((c) => c.method === 'moveToBackground').map((c) => c.args[0])).toEqual(['toolu_1', 'nope']);
  });

  it('session.search finds message text across sessions (audit Later)', async () => {
    const { call } = wire();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.deps.db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('m1', s.id, 'assistant', JSON.stringify([{ type: 'text', text: 'Use exponential backoff here' }]), 5);
    expect(await call('session.search', { query: 'BACKOFF' })).toEqual([
      { sessionId: s.id, projectId: env.projectId, messageId: 'm1', role: 'assistant', ts: 5, snippet: 'Use exponential backoff here', matchStart: 16, matchLength: 7, matches: [[16, 7]], cli: 'claude' },
    ]);
    expect(await call('session.search', { query: 'nothing like it' })).toEqual([]);
  });

  it('prompt.history: the project\'s earlier prompts across its chats, newest first, distinct, without CLI wrappers (IDX-350)', async () => {
    const { call } = wire();
    const a = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const b = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const ins = env.deps.db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
    const t = (text: string) => JSON.stringify([{ type: 'text', text }]);
    ins.run('h1', a.id, 'user', t('first prompt'), 1);
    ins.run('h2', a.id, 'assistant', t('an answer'), 2);
    ins.run('h3', b.id, 'user', t('second prompt\nwith two lines'), 3);
    ins.run('h4', b.id, 'user', t('first prompt'), 4);
    ins.run('h5', b.id, 'user', t('<local-command-stdout>Compacted</local-command-stdout>'), 5);
    ins.run('h6', b.id, 'user', JSON.stringify([{ type: 'image', path: '/x.png' }]), 6);
    expect(await call('prompt.history', { projectId: env.projectId })).toEqual(['first prompt', 'second prompt\nwith two lines']);
    expect(await call('prompt.history', { projectId: env.projectId, limit: 1 })).toEqual(['first prompt']);
  });

  it('serves the subsystem D additions: empty catalogues without a live session, NotFound for a turn without snapshots', async () => {
    const { call } = wire();
    expect(await call('session.commands', { projectId: '11111111-1111-4111-8111-111111111111' })).toEqual([]);
    expect(await call('session.models', { profileId: 'personal' })).toEqual([]);
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await expect(call('session.diff', { sessionId: s.id, messageId: 'turn:none' })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });

  it('answers ping and version', async () => {
    const { call } = wire();
    expect(await call('host.ping', {})).toEqual({ pong: true, ts: 1000 });
    expect(await call('host.version', {})).toEqual({ version: '0.0.0-test', protocol: 1 });
  });

  it('stops live sessions before promoting a sandbox', async () => {
    const { call } = wire();
    const sandbox = await env.projects.createSandbox({ name: 'promo' });
    const s = await env.sessions.create({ projectId: sandbox.id, kind: 'claude' });
    const dest = join(env.root, 'Code');
    mkdirSync(dest);
    const promoted = await call('project.promote', { id: sandbox.id, destDir: dest });
    expect(promoted).toMatchObject({ kind: 'repo', path: join(dest, 'promo') });
    expect(env.sessions.isLive(s.id)).toBe(false);
    expect(env.lastDriver().calls.at(-1)?.method).toBe('stop');
  });
});

describe('IDX-9 routes', () => {
  it('quick-starts a chat, renames projects and round-trips settings', async () => {
    const { call } = wire();
    const r = methods['session.quickStart'].result.parse(await call('session.quickStart', {}));
    expect(r.session.projectId).toBe(r.project.id);
    expect(await call('project.rename', { id: r.project.id, name: 'Notes' })).toMatchObject({ name: 'Notes' });
    expect(await call('settings.get', {})).toEqual({ sandboxCleanupDays: 0, claudePath: '', phoneAccessDefault: 'off', tidyEmptyChats: false, agentProgressSummaries: true });
    expect(await call('settings.set', { sandboxCleanupDays: 3 })).toEqual({ sandboxCleanupDays: 3, claudePath: '', phoneAccessDefault: 'off', tidyEmptyChats: false, agentProgressSummaries: true });
    expect(await call('settings.get', {})).toEqual({ sandboxCleanupDays: 3, claudePath: '', phoneAccessDefault: 'off', tidyEmptyChats: false, agentProgressSummaries: true });
  });
});

describe('IDX-30 archive routes', () => {
  it('session.unarchive restores an archived session (not live) and un-archives its project; project.unarchive restores a project', async () => {
    const { call } = wire();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const placed = env.sessions.get(s.id).lastEventAt;
    env.tick(60_000);
    await call('session.archive', { id: s.id });
    expect(env.sessions.get(s.id)).toMatchObject({ archived: true, archivedReason: 'you', archivedAt: expect.any(Number) });
    expect(env.sessions.get(s.id).lastEventAt).toBe(placed); // ticket 174: archiving is not activity (Restore puts it back in place)
    env.projects.archive(env.projectId);
    expect(env.sessions.list({ projectId: env.projectId }).map((x) => x.id)).toEqual([]);
    const restored = methods['session.unarchive'].result.parse(await call('session.unarchive', { id: s.id }));
    expect(restored).toMatchObject({ id: s.id, archived: false, status: 'idle' });
    expect(restored.archivedAt).toBeUndefined();
    expect(env.sessions.isLive(s.id)).toBe(false);
    expect(env.projects.get(env.projectId).archived).toBe(false);
    expect(env.sessions.list({ projectId: env.projectId }).map((x) => x.id)).toEqual([s.id]);

    env.projects.archive(env.projectId);
    const before = env.projects.get(env.projectId).lastOpenedAt;
    const p = methods['project.unarchive'].result.parse(await call('project.unarchive', { id: env.projectId }));
    expect(p).toMatchObject({ archived: false, lastOpenedAt: before });
  });

  it('unarchive of an unknown id is NotFound; of a live session is a no-op', async () => {
    const { call } = wire();
    await expect(call('session.unarchive', { id: 'nope' })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
    await expect(call('project.unarchive', { id: '11111111-1111-4111-8111-111111111111' })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(await call('session.unarchive', { id: s.id })).toMatchObject({ archived: false });
    expect(env.sessions.isLive(s.id)).toBe(true);
  });

  it('emits a session event so other windows see the restore', async () => {
    const { call } = wire();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await call('session.archive', { id: s.id });
    env.events.length = 0;
    await call('session.unarchive', { id: s.id });
    const seen = env.eventsOf('session.event').filter((e) => e.event.type === 'session');
    expect(seen.at(-1)).toMatchObject({ sessionId: s.id, event: { type: 'session', session: { archived: false } } });
  });
});
