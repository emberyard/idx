import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pickImageType, saveClipboardImage } from './clipboard-image';

let root = '';
afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); });

const deps = (png: Buffer | null) => {
  root = mkdtempSync(join(tmpdir(), 'idx-clip-'));
  return {
    readPng: async () => png, dir: join(root, 'screenshots'), newId: () => 'u-1',
    mkdir: async (d: string) => { await mkdir(d, { recursive: true }); }, writeFile: (p: string, b: Buffer) => writeFile(p, b),
  };
};

describe('saveClipboardImage', () => {
  it('writes the clipboard PNG to <data>/screenshots/<uuid>.png and returns the path', async () => {
    const d = deps(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const path = await saveClipboardImage(d);
    expect(path).toBe(join(root, 'screenshots', 'u-1.png'));
    expect([...readFileSync(path!)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  });
  it('returns null (and writes nothing) when the clipboard has no image', async () => {
    expect(await saveClipboardImage(deps(null))).toBeNull();
    expect(await saveClipboardImage(deps(Buffer.alloc(0)))).toBeNull();
  });
  it('a clipboard read that throws counts as "no image"', async () => {
    expect(await saveClipboardImage({ ...deps(null), readPng: () => Promise.reject(new Error('denied')) })).toBeNull();
  });
  it('prefers PNG, else the first image type, else nothing', () => {
    expect(pickImageType(['image/tiff', 'image/png'])).toBe('image/png');
    expect(pickImageType(['text/plain', 'image/tiff'])).toBe('image/tiff');
    expect(pickImageType(['text/plain'])).toBeNull();
  });
});
