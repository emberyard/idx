import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { relativeToFolder } from '../src/review/git-read.js';

describe('relativeToFolder', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

  it('resolves a chat folder that is a symlink, and a file that is not on disk yet', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-rel-'));
    dirs.push(dir);
    const repo = join(dir, 'repo');
    const link = join(dir, 'link');
    mkdirSync(repo);
    writeFileSync(join(repo, 'a.txt'), 'a');
    symlinkSync(repo, link);
    expect(relativeToFolder(repo, link, 'a.txt')).toBe('a.txt');
    expect(relativeToFolder(repo, link, 'missing.txt')).toBe('missing.txt');
  });
});
