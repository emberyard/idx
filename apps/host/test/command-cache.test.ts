import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CommandCache } from '../src/sessions/command-cache.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let dir = '';
let env: SessionEnv | null = null;
afterEach(async () => {
  if (env) { await env.sessions.stopAll(); env.cleanup(); env = null; }
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('CommandCache (IDX-45)', () => {
  it('per project, falls back to the last list seen anywhere, survives a restart, ignores empty lists', () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-cmd-'));
    const file = join(dir, 'c.json');
    const c = new CommandCache(file);
    expect(c.read('p1')).toEqual([]);
    c.write('p1', [{ name: 'review', description: 'r' }]);
    c.write('p2', [{ name: 'deploy', description: 'd' }]);
    c.write('p2', []);
    expect(c.read('p1')).toEqual([{ name: 'review', description: 'r' }]);
    expect(c.read('p3')).toEqual([{ name: 'deploy', description: 'd' }]);
    expect(c.read(undefined)).toEqual([{ name: 'deploy', description: 'd' }]);
    expect(new CommandCache(file).read('p1')).toEqual([{ name: 'review', description: 'r' }]);
  });
});

describe('session.commands (IDX-45)', () => {
  it('live session → the driver list with terminal-only marked; stopped or no session → the cached list', async () => {
    env = makeSessionEnv();
    expect(await env.sessions.commands(env.projectId, undefined)).toEqual([]);
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().commands = [
      { name: 'review', description: 'Review', argumentHint: '[pr]', terminalOnly: false },
      { name: 'login', description: 'Sign in', argumentHint: '', terminalOnly: true },
    ];
    const live = await env.sessions.commands(env.projectId, s.id);
    expect(live).toEqual([{ name: 'review', description: 'Review', argumentHint: '[pr]' }, { name: 'login', description: 'Sign in', terminalOnly: true }]);
    await env.sessions.stopAll();
    expect(await env.sessions.commands(env.projectId, s.id)).toEqual(live);
    expect(await env.sessions.commands(env.projectId, undefined)).toEqual(live);
    expect(await env.sessions.commands('other-project', undefined)).toEqual(live);
  });
});
