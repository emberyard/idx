import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DAY_MS, SANDBOX_CLEANUP_DEFAULT_DAYS } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { ProjectService } from '../src/projects/project-service.js';
import { quickChatName, titleFromPrompt } from '../src/projects/sandbox.js';
import { SettingsService } from '../src/settings/settings-service.js';
import { applySandboxCleanup } from '../src/start-host.js';
import { makeTestEnv, type TestEnv } from './helpers.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

describe('quick chat naming', () => {
  it('names quick chats chat-<short id>', () => {
    expect(quickChatName()).toMatch(/^chat-[a-z2-9]{6}$/);
    expect(quickChatName(() => 0)).toBe('chat-aaaaaa');
  });
  it('excerpts a prompt (the list preview and the legacy title): whitespace collapsed, cut at a word near the max', () => {
    expect(titleFromPrompt('  fix the\n login   bug ', 40)).toBe('fix the login bug');
    expect(titleFromPrompt('Refactor the session service so that quick chats get a title', 40)).toBe('Refactor the session service so that…');
    expect(titleFromPrompt('x'.repeat(50), 40)).toBe(`${'x'.repeat(40)}…`);
    expect(titleFromPrompt('   ', 40)).toBe('');
  });
});

describe('ProjectService: rename, auto-title, cleanup', () => {
  let env: TestEnv;
  afterEach(() => env.cleanup());

  it('renames a project and broadcasts project.changed', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox();
    const renamed = projects.rename(p.id, '  Landing page ');
    expect(renamed).toMatchObject({ id: p.id, name: 'Landing page', path: p.path });
    expect(env.eventsOf('project.changed').at(-1)).toEqual({ project: renamed });
    expect(() => projects.rename(p.id, ' ')).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
    expect(() => projects.rename('nope', 'x')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
    // A user rename is final: the first prompt no longer titles it.
    expect(projects.autoTitle(p.id, 'something else')).toBeUndefined();
  });

  it('auto-titles a default-named sandbox once; never a named sandbox or a repo', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const auto = await projects.createSandbox();
    const quick = await projects.createSandbox({ name: 'chat-abc234', autoNamed: true });
    const named = await projects.createSandbox({ name: 'keeper' });
    const repoDir = join(env.root, 'repo');
    mkdirSync(repoDir);
    const repo = projects.create({ path: repoDir });
    expect(projects.autoTitle(auto.id, 'Build a landing page')?.name).toBe('Build a landing page');
    expect(projects.autoTitle(auto.id, 'second prompt')).toBeUndefined();
    expect(projects.autoTitle(quick.id, 'Fix flaky tests')).toMatchObject({ name: 'Fix flaky tests', path: quick.path });
    expect(projects.autoTitle(named.id, 'x')).toBeUndefined();
    expect(projects.autoTitle(repo.id, 'x')).toBeUndefined();
    expect(env.eventsOf('project.changed').at(-1)?.project.name).toBe('Fix flaky tests');
  });

  it('promotes into a folder named after the (titled) project', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox({ name: 'chat-abc234', autoNamed: true });
    projects.autoTitle(p.id, 'Fix login bug');
    const dest = join(env.root, 'Code');
    mkdirSync(dest);
    expect((await projects.promote({ id: p.id, destDir: dest })).path).toBe(join(dest, 'fix-login-bug'));
  });

  it('discards a sandbox (row and folder) and refuses repos', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox({ name: 'gone' });
    await projects.discardSandbox(p.id);
    expect(existsSync(p.path)).toBe(false);
    expect(projects.list({ includeArchived: true })).toEqual([]);
    const repo = projects.create({ path: env.root });
    await expect(projects.discardSandbox(repo.id)).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('archives only sandboxes idle longer than N days (folders kept); 0 = never', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const old = await projects.createSandbox({ name: 'old' });
    const repo = projects.create({ path: env.root });
    env.tick(20 * DAY_MS);
    const fresh = await projects.createSandbox({ name: 'fresh' });
    expect(projects.archiveIdleSandboxes(0)).toEqual([]);
    const archived = projects.archiveIdleSandboxes(14);
    expect(archived.map((p) => p.id)).toEqual([old.id]);
    expect(existsSync(old.path)).toBe(true);
    expect(projects.list().map((p) => p.id).sort()).toEqual([fresh.id, repo.id].sort());
    expect(projects.list({ includeArchived: true })).toHaveLength(3);
  });
});

describe('SettingsService', () => {
  let env: TestEnv;
  afterEach(() => env.cleanup());

  it('IDX-38: an optional key without a default (geminiPath) reads back after set', () => {
    env = makeTestEnv();
    const settings = new SettingsService(env.deps);
    expect(settings.get().geminiPath).toBeUndefined();
    settings.set({ geminiPath: '/opt/g/gemini' });
    expect(settings.get().geminiPath).toBe('/opt/g/gemini');
    expect(new SettingsService(env.deps).get().geminiPath).toBe('/opt/g/gemini');
  });

  it('defaults, merges partial updates, persists, and ignores bad rows', () => {
    env = makeTestEnv();
    const settings = new SettingsService(env.deps);
    expect(settings.get()).toEqual({ sandboxCleanupDays: SANDBOX_CLEANUP_DEFAULT_DAYS, claudePath: '', phoneAccessDefault: 'off', tidyEmptyChats: true, agentProgressSummaries: true });
    expect(settings.set({ sandboxCleanupDays: 30 })).toEqual({ sandboxCleanupDays: 30, claudePath: '', phoneAccessDefault: 'off', tidyEmptyChats: true, agentProgressSummaries: true });
    expect(new SettingsService(env.deps).get()).toEqual({ sandboxCleanupDays: 30, claudePath: '', phoneAccessDefault: 'off', tidyEmptyChats: true, agentProgressSummaries: true });
    expect(() => settings.set({ sandboxCleanupDays: -2 })).toThrow();
    env.deps.db.prepare("UPDATE settings SET value = '\"x\"' WHERE key = 'sandboxCleanupDays'").run();
    expect(settings.get()).toEqual({ sandboxCleanupDays: SANDBOX_CLEANUP_DEFAULT_DAYS, claudePath: '', phoneAccessDefault: 'off', tidyEmptyChats: true, agentProgressSummaries: true });
    // IDX-47: the Claude Code path round-trips and clears back to automatic.
    expect(settings.set({ claudePath: '/opt/homebrew/bin/claude' }).claudePath).toBe('/opt/homebrew/bin/claude');
    expect(new SettingsService(env.deps).get().claudePath).toBe('/opt/homebrew/bin/claude');
    expect(settings.set({ claudePath: '', phoneAccessDefault: 'off', tidyEmptyChats: true, agentProgressSummaries: true }).claudePath).toBe('');
  });

  it('IDX-192: firstTime is true once per name, then false across restarts', () => {
    env = makeTestEnv();
    expect(new SettingsService(env.deps).firstTime('x')).toBe(true);
    expect(new SettingsService(env.deps).firstTime('x')).toBe(false);
    expect(new SettingsService(env.deps).firstTime('y')).toBe(true);
    expect(new SettingsService(env.deps).get().tidyEmptyChats).toBe(true); // markers are not settings
  });

  it('startup cleanup applies the setting', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const settings = new SettingsService(env.deps);
    const old = await projects.createSandbox({ name: 'old' });
    env.tick(3 * DAY_MS);
    settings.set({ sandboxCleanupDays: 0 });
    applySandboxCleanup(projects, settings, env.deps.log);
    expect(projects.get(old.id).archived).toBe(false);
    settings.set({ sandboxCleanupDays: 2 });
    applySandboxCleanup(projects, settings, env.deps.log);
    expect(projects.get(old.id).archived).toBe(true);
  });
});

describe('SessionService: quick start and first-prompt titles', () => {
  let env: SessionEnv;
  afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

  it('creates a sandbox and a running Claude session in it in one call', async () => {
    env = makeSessionEnv();
    const { project, session } = await env.sessions.quickStart({ permissionMode: 'plan' });
    expect(project).toMatchObject({ kind: 'sandbox', name: expect.stringMatching(/^chat-/) });
    expect(existsSync(join(project.path, '.git'))).toBe(true);
    expect(session).toMatchObject({ projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'plan', status: 'idle' });
    expect(env.lastDriver().started?.cwd).toBe(project.path);
  });

  it('validates the profile before creating anything', async () => {
    env = makeSessionEnv();
    const before = env.projects.list().length;
    await expect(env.sessions.quickStart({ profileId: 'nope' })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
    expect(env.projects.list({ includeArchived: true })).toHaveLength(before);
  });

  it('the first prompt titles the sandbox and the session; later prompts do not', async () => {
    env = makeSessionEnv({ autoReply: true });
    const { project, session } = await env.sessions.quickStart();
    await env.sessions.send(session.id, { text: 'Write a haiku about\nsandboxes' });
    expect(env.projects.get(project.id).name).toBe('Write a haiku about sandboxes');
    expect(env.sessions.get(session.id).title).toBe('Write a haiku about sandboxes');
    expect(env.eventsOf('project.changed').at(-1)?.project.name).toBe('Write a haiku about sandboxes');
    await env.sessions.send(session.id, { text: 'another one' });
    expect(env.projects.get(project.id).name).toBe('Write a haiku about sandboxes');
  });

  it('IDX-61: started from a prompt, the folder is <date>-<first words>-<id> and Claude runs in it from the start', async () => {
    env = makeSessionEnv({ autoReply: true });
    const { project, session } = await env.sessions.quickStart({ firstPrompt: 'Write a haiku about sandboxes' });
    expect(project.path.split('/').pop()).toMatch(/^\d{4}-\d{2}-\d{2}-write-a-haiku-about-sandboxes-[a-z0-9]{6}$/);
    expect(env.lastDriver().started?.cwd).toBe(project.path);
    await env.sessions.send(session.id, { text: 'Write a haiku about sandboxes' });
    expect(env.projects.get(project.id)).toMatchObject({ name: 'Write a haiku about sandboxes', path: project.path });
  });

  it('an over-long naming hint is cut by the host: the start does not fail and the folder name stays short', async () => {
    env = makeSessionEnv({ autoReply: true });
    const { project } = await env.sessions.quickStart({ firstPrompt: `Plan the release ${'very long '.repeat(2000)}` });
    const folder = project.path.split('/').pop()!;
    expect(folder).toMatch(/^\d{4}-\d{2}-\d{2}-plan-the-release-very-long-[a-z0-9]{6}$/);
    expect(folder.length).toBeLessThan(80);
  });

  it('a chat still carrying the old default title ("New session") is titled by its first prompt too', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', title: 'New session' });
    await env.sessions.send(s.id, { text: 'hello there' });
    expect(env.sessions.get(s.id).title).toBe('Hello there');
  });

  it('leaves real projects alone on the first prompt', async () => {
    env = makeSessionEnv({ autoReply: true });
    const name = env.projects.get(env.projectId).name;
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hello there' });
    expect(env.projects.get(env.projectId).name).toBe(name);
  });
});
