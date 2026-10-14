import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { historyImageSaver } from './history-images.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'idx-hist-img-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('historyImageSaver (IDX-224)', () => {
  it('writes <sha256>.<ext> once, whatever the number of imports', async () => {
    const save = historyImageSaver(join(dir, 'screenshots'));
    const a = await save(Buffer.from('PIXELS'), 'image/png');
    const b = await save(Buffer.from('PIXELS'), 'image/png');
    expect(a).toMatch(/\/[0-9a-f]{64}\.png$/);
    expect(b).toBe(a);
    expect((await readFile(a!)).toString()).toBe('PIXELS');
    expect(await readdir(join(dir, 'screenshots'))).toHaveLength(1);
  });
  it('refuses an unknown type or an empty row', async () => {
    const save = historyImageSaver(dir);
    expect(await save(Buffer.from('x'), 'image/tiff')).toBeNull();
    expect(await save(Buffer.alloc(0), 'image/png')).toBeNull();
  });
});
