import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { ProjectService } from '../src/projects/project-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());

function setup() {
  env = makeTestEnv();
  const dir = join(env.root, 'code', 'demo');
  mkdirSync(dir, { recursive: true });
  return { projects: new ProjectService(env.deps), dir };
}

describe('ProjectService basics', () => {
  it('creates a repo project from an existing folder and emits project.changed', () => {
    const { projects, dir } = setup();
    const p = projects.create({ path: dir });
    expect(p).toMatchObject({ name: 'demo', path: dir, kind: 'repo', pinned: false, archived: false, createdAt: 1000, lastOpenedAt: 1000 });
    expect(env.eventsOf('project.changed')).toEqual([{ project: p }]);
  });

  it('marks folders under the sandbox root as sandboxes', () => {
    const { projects } = setup();
    const dir = join(env.deps.paths.sandboxes, 'x');
    mkdirSync(dir);
    expect(projects.create({ path: dir }).kind).toBe('sandbox');
  });

  it('rejects relative or missing paths', () => {
    const { projects } = setup();
    expect(() => projects.create({ path: 'rel/path' })).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
    expect(() => projects.create({ path: join(env.root, 'missing') })).toThrow(expect.objectContaining({ code: RpcErrorCode.InvalidParams }));
  });

  it('re-creating an existing path opens it instead of duplicating', () => {
    const { projects, dir } = setup();
    const a = projects.create({ path: dir });
    projects.archive(a.id);
    env.tick(10);
    const b = projects.create({ path: `${dir}/` });
    expect(b.id).toBe(a.id);
    expect(b.archived).toBe(false);
    expect(b.lastOpenedAt).toBe(1010);
  });

  it('lists by pinned then recency and hides archived unless asked', () => {
    const { projects, dir } = setup();
    const other = join(env.root, 'code', 'other');
    mkdirSync(other);
    const a = projects.create({ path: dir });
    env.tick(5);
    const b = projects.create({ path: other });
    expect(projects.list().map((p) => p.id)).toEqual([b.id, a.id]);
    env.tick(5);
    projects.open(a.id);
    expect(projects.list().map((p) => p.id)).toEqual([a.id, b.id]);
    projects.archive(b.id);
    expect(projects.list().map((p) => p.id)).toEqual([a.id]);
    expect(projects.list({ includeArchived: true })).toHaveLength(2);
  });

  it('404s unknown ids', () => {
    const { projects } = setup();
    expect(() => projects.open('nope')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });
});
