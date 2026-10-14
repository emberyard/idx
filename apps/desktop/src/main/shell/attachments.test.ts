import { describe, expect, it, vi } from 'vitest';
import { COMPOSER } from '@idx/protocol/config';
import { fitWithin, imagePlan, isImagePath, prepareAttachment, type PrepareDeps } from './attachments';

const deps = (over: Partial<PrepareDeps> = {}): PrepareDeps => ({
  store: vi.fn(async (p: string) => `/data/screenshots/h1/${p.split("/").pop()}`),
  stat: vi.fn(async () => ({ isDirectory: false, size: 10 })),
  imageSize: vi.fn(async () => ({ width: 800, height: 600 })),
  reencode: vi.fn(async (_p: string, _e: number, out: string) => out),
  outDir: '/data/screenshots',
  newId: () => 'n1',
  ...over,
});

describe('prepareAttachment (IDX-45)', () => {
  it('a missing path is refused as missing', async () => {
    expect(await prepareAttachment('/nope.txt', deps({ stat: async () => null }))).toEqual({ path: '/nope.txt', ok: false, reason: 'missing' });
    expect(await prepareAttachment('/boom.txt', deps({ stat: async () => { throw new Error('boom'); } }))).toMatchObject({ ok: false, reason: 'missing' });
  });
  it('a folder attaches as a dir; a normal file as a file', async () => {
    expect(await prepareAttachment('/src', deps({ stat: async () => ({ isDirectory: true, size: 0 }) }))).toMatchObject({ ok: true, kind: 'dir', sendPath: '/src' });
    expect(await prepareAttachment('/a/notes.md', deps())).toEqual({ path: '/a/notes.md', ok: true, kind: 'file', sendPath: '/a/notes.md', size: 10 });
  });
  it('a file over the size cap is refused as too large', async () => {
    const d = deps({ stat: async () => ({ isDirectory: false, size: COMPOSER.maxFileBytes + 1 }) });
    expect(await prepareAttachment('/big.zip', d)).toMatchObject({ ok: false, reason: 'too-large' });
  });
  it('a small PNG goes as is, but as IDX\'s own copy with its real size (IDX-224)', async () => {
    const d = deps();
    expect(await prepareAttachment('/s/shot.png', d)).toEqual({ path: '/s/shot.png', ok: true, kind: 'image', sendPath: '/data/screenshots/h1/shot.png', size: 10, width: 800, height: 600 });
    expect(d.reencode).not.toHaveBeenCalled();
    expect(d.imageSize).toHaveBeenCalledWith('/data/screenshots/h1/shot.png'); // sized from the copy, never the temp original
  });
  it('IDX-224: a screenshot name with the narrow no-break space, spaces and parentheses keeps its name in the copy', async () => {
    const name = 'Screenshot 2026-10-14 at 8.43.11\u202fPM (2).png';
    const r = await prepareAttachment(`/var/folders/x/T/TemporaryItems/NSIRD_screencaptureui_ab/${name}`, deps());
    expect(r).toMatchObject({ ok: true, sendPath: `/data/screenshots/h1/${name}` });
  });
  it('IDX-224: the copy is the only read of the original: a vanished or blocked source is refused with its own reason', async () => {
    const gone = Object.assign(new Error('gone'), { code: 'ENOENT' });
    const blocked = Object.assign(new Error('Operation not permitted'), { code: 'EPERM' });
    expect(await prepareAttachment('/t/a.png', deps({ store: async () => { throw gone; } }))).toEqual({ path: '/t/a.png', ok: false, reason: 'missing' });
    expect(await prepareAttachment('/t/a.png', deps({ store: async () => { throw blocked; } }))).toEqual({ path: '/t/a.png', ok: false, reason: 'not-permitted' });
    expect(await prepareAttachment('/t/a.png', deps({ store: async () => { throw new Error('EIO'); } }))).toMatchObject({ ok: false, reason: 'unreadable' });
    expect(await prepareAttachment('/t/a.png', deps({ stat: async () => { throw blocked; } }))).toMatchObject({ ok: false, reason: 'not-permitted' });
  });
  it('a plain file is not copied (the CLI reads it by path)', async () => {
    const d = deps();
    await prepareAttachment('/a/notes.md', d);
    expect(d.store).not.toHaveBeenCalled();
  });
  it('a 5K screenshot is scaled to the model edge; HEIC is converted', async () => {
    const big = deps({ imageSize: async () => ({ width: 5120, height: 2880 }) });
    expect(await prepareAttachment('/s/shot.png', big)).toMatchObject({ ok: true, kind: 'image', sendPath: '/data/screenshots/n1.png', width: 2576, height: 1449 });
    expect(big.reencode).toHaveBeenCalledWith('/data/screenshots/h1/shot.png', COMPOSER.imageMaxLongEdgePx, '/data/screenshots/n1.png');
    const heic = deps();
    expect(await prepareAttachment('/p/IMG_1.HEIC', heic)).toMatchObject({ ok: true, sendPath: '/data/screenshots/n1.png' });
    // Small but unsupported, or heavy but within the edge: re-encoded without scaling (never upscaled).
    expect(heic.reencode).toHaveBeenCalledWith('/data/screenshots/h1/IMG_1.HEIC', null, '/data/screenshots/n1.png');
    const heavy = deps({ stat: async () => ({ isDirectory: false, size: COMPOSER.imageMaxBytes + 1 }), imageSize: async () => ({ width: 2000, height: 1000 }) });
    await prepareAttachment('/p/photo.png', heavy);
    expect(heavy.reencode).toHaveBeenCalledWith('/data/screenshots/h1/photo.png', null, '/data/screenshots/n1.png');
  });
  it('an image macOS cannot decode is refused (never sent to fail later)', async () => {
    expect(await prepareAttachment('/p/x.png', deps({ imageSize: async () => null }))).toMatchObject({ ok: false, reason: 'unreadable-image' });
    expect(await prepareAttachment('/p/x.heic', deps({ imageSize: async () => null }))).toMatchObject({ ok: false, reason: 'unsupported-image' });
    expect(await prepareAttachment('/p/x.tiff', deps({ reencode: async () => null }))).toMatchObject({ ok: false, reason: 'unsupported-image' });
  });
});

describe('image helpers', () => {
  it('imagePlan: unsupported format, long edge or bytes → re-encode', () => {
    expect(imagePlan('png', 10, { width: 100, height: 100 })).toBe('as-is');
    expect(imagePlan('tiff', 10, { width: 100, height: 100 })).toBe('reencode');
    expect(imagePlan('jpg', 10, { width: COMPOSER.imageMaxLongEdgePx + 1, height: 10 })).toBe('reencode');
    expect(imagePlan('png', COMPOSER.imageMaxBytes + 1, { width: 10, height: 10 })).toBe('reencode');
  });
  it('isImagePath and fitWithin', () => {
    expect(isImagePath('/a/b.JPG')).toBe(true);
    expect(isImagePath('/a/b.heic')).toBe(true);
    expect(isImagePath('/a/b.ts')).toBe(false);
    expect(fitWithin({ width: 5120, height: 2880 }, 2560)).toEqual({ width: 2560, height: 1440 });
    expect(fitWithin({ width: 100, height: 50 }, 2560)).toEqual({ width: 100, height: 50 });
  });
});
