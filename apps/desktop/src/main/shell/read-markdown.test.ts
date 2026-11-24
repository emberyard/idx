import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FILES } from '@idx/protocol/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readMarkdown } from './read-markdown';

describe('IDX-917 readMarkdown (markdown notes outside a project)', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'idx-md-'));
    await writeFile(join(dir, 'note.md'), '# Hello\n');
    await writeFile(join(dir, 'secret.txt'), 'nope');
    await writeFile(join(dir, 'big.md'), 'x'.repeat(FILES.readMaxBytes + 1));
    await mkdir(join(dir, 'folder.md'));
    await symlink(join(dir, 'secret.txt'), join(dir, 'link.md'));
    await symlink(join(dir, 'note.md'), join(dir, 'ok.md'));
  });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

  it('reads a markdown file as text', async () => {
    expect(await readMarkdown(join(dir, 'note.md'))).toEqual({ kind: 'text', text: '# Hello\n' });
  });
  it('refuses other extensions, folders, missing and relative paths', async () => {
    expect(await readMarkdown(join(dir, 'secret.txt'))).toBeNull();
    expect(await readMarkdown(join(dir, 'folder.md'))).toBeNull();
    expect(await readMarkdown(join(dir, 'missing.md'))).toBeNull();
    expect(await readMarkdown('note.md')).toBeNull();
  });
  it('says too large instead of reading a big file', async () => {
    expect(await readMarkdown(join(dir, 'big.md'))).toEqual({ kind: 'too_large', size: FILES.readMaxBytes + 1 });
  });
  it('follows a markdown symlink and refuses a link to another kind of file', async () => {
    expect(await readMarkdown(join(dir, 'link.md'))).toBeNull();
    expect(await readMarkdown(join(dir, 'ok.md'))).toEqual({ kind: 'text', text: '# Hello\n' });
  });
});
