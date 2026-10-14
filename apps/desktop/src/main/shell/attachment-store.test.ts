import { mkdtemp, readFile, readdir, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isInside, storedFileName, storeImage } from './attachment-store';

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'idx-store-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('storeImage (IDX-224)', () => {
  it('copies the bytes under the store with the original name, including the narrow no-break space', async () => {
    const name = 'Screenshot 2026-10-14 at 8.43.11 PM.png';
    const src = join(root, 'tmp dir (1)', name);
    await mkdir(join(root, 'tmp dir (1)'));
    await writeFile(src, Buffer.from('PNGDATA'));
    const store = join(root, 'store');
    const out = await storeImage(src, store);
    expect(out.startsWith(`${store}/`)).toBe(true);
    expect(out.endsWith(`/${name}`)).toBe(true);
    expect((await readFile(out)).toString()).toBe('PNGDATA');
    // the original vanishing later changes nothing: the copy is what chats read
    await rm(src);
    expect((await stat(out)).size).toBe(7);
  });
  it('the same bytes are one file (the paste flow checks, then attaches)', async () => {
    const src = join(root, 'a.png');
    await writeFile(src, Buffer.from('SAME'));
    const store = join(root, 'store');
    const a = await storeImage(src, store);
    const b = await storeImage(src, store);
    expect(b).toBe(a);
    expect((await readdir(store)).length).toBe(1);
  });
  it('different bytes under the same name do not overwrite each other', async () => {
    const store = join(root, 'store');
    await writeFile(join(root, 'shot.png'), Buffer.from('ONE'));
    const a = await storeImage(join(root, 'shot.png'), store);
    await writeFile(join(root, 'shot.png'), Buffer.from('TWO!'));
    const b = await storeImage(join(root, 'shot.png'), store);
    expect(b).not.toBe(a);
    expect((await readFile(a)).toString()).toBe('ONE');
  });
  it('a file already in the store is returned as is; a missing source throws ENOENT', async () => {
    const store = join(root, 'store');
    await mkdir(store);
    await writeFile(join(store, 'u.png'), Buffer.from('X'));
    expect(await storeImage(join(store, 'u.png'), store)).toBe(join(store, 'u.png'));
    await expect(storeImage(join(root, 'nope.png'), store)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(storeImage(join(store, 'gone.png'), store)).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('helpers', () => {
    expect(storedFileName('/a/b/c d.png')).toBe('c d.png');
    expect(storedFileName('/a/..')).toBe('image');
    expect(isInside('/d/s/x.png', '/d/s')).toBe(true);
    expect(isInside('/d/sx/x.png', '/d/s')).toBe(false);
    expect(isInside('/d/s', '/d/s')).toBe(false);
  });
});
