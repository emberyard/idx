import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cloneGitRepo } from '../src/projects/clone.js';
import { filterListenPorts, parseLsofListen, parsePsGroups } from '../src/preview/ports.js';

describe('clone and preview ports', () => {
  const roots: string[] = [];
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

  it('refuses a bad git url before running git', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'idx-clone-'));
    roots.push(parent);
    await expect(cloneGitRepo({ url: 'https://example.com/a b.git', parent, exec: async () => { throw new Error('git ran'); } })).rejects.toThrow(/Could not clone/);
  });

  it('clones with execFile argv and no shell', async () => {
    const parent = mkdtempSync(join(tmpdir(), 'idx-clone-'));
    roots.push(parent);
    const calls: string[][] = [];
    const dest = await cloneGitRepo({
      url: 'file:///tmp/repo.git',
      parent,
      exec: async (file, args) => {
        calls.push([file, ...args]);
        return { stdout: '', stderr: '' };
      },
    });
    expect(calls).toEqual([['git', 'clone', '--', 'file:///tmp/repo.git', dest]]);
    expect(dest.startsWith(parent)).toBe(true);
  });

  it('keeps only listen ports whose group is a child this host started', () => {
    const listens = parseLsofListen('node  42 user  TCP 127.0.0.1:3000 (LISTEN)\nnode  9 user  TCP *:4000 (LISTEN)\n');
    const groups = parsePsGroups('42 7\n9 9\n');
    expect(filterListenPorts(listens, groups, new Set([7]))).toEqual([{ pid: 42, port: 3000, address: '127.0.0.1' }]);
  });
});
