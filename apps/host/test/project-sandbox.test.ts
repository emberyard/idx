import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { ProjectService } from '../src/projects/project-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

// IDX-707: these tests create sandboxes, and every sandbox runs a real `git init` (product behaviour, asserted below). It takes
// ~60 ms idle but several seconds when the Mac is saturated (a parallel build, other test files), over the 5 s default. A hang here
// is forever, so a 30 s bound still catches one and ends the false failures.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let env: TestEnv;
afterEach(() => env.cleanup());

describe('sandboxes', () => {
  it('archiving a sandbox only hides it: the folder stays on disk and open() brings it back', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox({ name: 'keep me' });
    expect(projects.archive(p.id).archived).toBe(true);
    expect(existsSync(join(p.path, '.git'))).toBe(true);
    expect(projects.list().some((x) => x.id === p.id)).toBe(false);
    expect(projects.open(p.id).archived).toBe(false);
  });

  it('creates a git-initialised sandbox under the sandbox root', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox({ name: 'Landing Page' });
    expect(p).toMatchObject({ name: 'Landing Page', kind: 'sandbox', path: join(env.deps.paths.sandboxes, 'landing-page') });
    expect(existsSync(join(p.path, '.git'))).toBe(true);
  });

  it('defaults to a unique chat-<id> name (never two alike in one minute) and de-duplicates folders', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const a = await projects.createSandbox({ name: 'demo' });
    const b = await projects.createSandbox({ name: 'Demo' });
    expect(b.path).toBe(`${a.path}-2`);
    const c = await projects.createSandbox();
    const d = await projects.createSandbox();
    expect(c.name).toMatch(/^chat-[a-z2-9]{6}$/);
    expect(d.name).not.toBe(c.name);
    expect(d.path).not.toBe(c.path);
  });

  it('promotes a sandbox to a chosen folder and marks it a repo', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox({ name: 'keeper' });
    const dest = join(env.root, 'Code');
    mkdirSync(dest);
    const promoted = await projects.promote({ id: p.id, destDir: dest });
    expect(promoted).toMatchObject({ id: p.id, kind: 'repo', path: join(dest, 'keeper') });
    expect(existsSync(join(dest, 'keeper', '.git'))).toBe(true);
    expect(existsSync(p.path)).toBe(false);
    expect(env.eventsOf('project.changed').at(-1)).toEqual({ project: promoted });
  });

  it('refuses non-sandboxes, destinations inside the sandbox root, missing folders and collisions', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox({ name: 'x' });
    const repoDir = join(env.root, 'repo');
    mkdirSync(repoDir);
    const repo = projects.create({ path: repoDir });
    await expect(projects.promote({ id: repo.id, destDir: env.root })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(projects.promote({ id: p.id, destDir: env.deps.paths.sandboxes })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    await expect(projects.promote({ id: p.id, destDir: join(env.root, 'nope') })).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    mkdirSync(join(env.root, 'x'));
    await expect(projects.promote({ id: p.id, destDir: env.root })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });
});

describe('quick chat folders from the first prompt (IDX-61)', () => {
  it('names the folder <date>-<first words>-<id> at creation; the display name stays the placeholder until the prompt titles it', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox({ name: 'chat-abcdef', autoNamed: true, firstPrompt: 'Make the add helper reject NaN' });
    const folder = p.path.split('/').pop() ?? '';
    expect(folder).toMatch(/^\d{4}-\d{2}-\d{2}-make-the-add-helper-reject-[a-z0-9]{6}$/);
    expect(p.name).toBe('chat-abcdef');
    expect(existsSync(join(p.path, '.git'))).toBe(true);
    expect(projects.autoTitle(p.id, 'Make the add helper reject NaN')?.name).toBe('Make the add helper reject NaN');
    expect(projects.get(p.id).path).toBe(p.path); // never moved: Claude Code already runs in it
  });
  it('existing and unnamed quick chats keep the chat-<id> folder', async () => {
    env = makeTestEnv();
    const projects = new ProjectService(env.deps);
    const p = await projects.createSandbox();
    expect(p.path.split('/').pop()).toMatch(/^chat-[a-z0-9]{6}$/);
  });
});
