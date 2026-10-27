import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pathInfo } from './path-info';

describe('IDX-634 pathInfo (stat only)', () => {
  it('files, folders (spaces too), ~ paths, missing and unreadable paths', async () => {
    const root = await mkdtemp(join(tmpdir(), 'idx-pathinfo-'));
    const dir = join(root, 'Application Support', 'sb');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'grok.html'), '<p>hi</p>');
    await writeFile(join(root, 'secret.txt'), 'x');
    await chmod(join(root, 'secret.txt'), 0o000);
    const res = await pathInfo([join(dir, 'grok.html'), dir, '~/sb', join(root, 'nope.md'), 'relative/a.md', join(root, 'secret.txt')], join(root, 'Application Support'));
    expect(res[0]).toEqual({ abs: join(dir, 'grok.html'), kind: 'file', size: 9 });
    expect(res[1]).toEqual({ abs: dir, kind: 'dir' });
    expect(res[2]).toEqual({ abs: dir, kind: 'dir' });
    expect(res[3]).toBeNull();
    expect(res[4]).toBeNull();
    expect(res[5]).toBeNull();
  });
});
