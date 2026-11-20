import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ nativeImage: { createThumbnailFromPath: vi.fn(async () => ({ isEmpty: () => false, toDataURL: () => 'data:image/png;base64,AA' })) } }));
vi.mock('node:fs/promises', () => ({ realpath: vi.fn(async (p: string) => p) }));

const { fileThumbnail } = await import('./file-thumbnail');

describe('ticket 1247 r2: PDF first-page thumbnail (Quick Look, main process)', () => {
  const roots = async () => ['/work/p'];
  it('a PDF inside a served project folder gets a picture', async () => {
    expect(await fileThumbnail('/work/p/docs/spec.pdf', roots, 'darwin')).toBe('data:image/png;base64,AA');
  });
  it('outside the project, another type, or Linux: nothing', async () => {
    expect(await fileThumbnail('/etc/x.pdf', roots, 'darwin')).toBeNull();
    expect(await fileThumbnail('/work/p/a.zip', roots, 'darwin')).toBeNull();
    expect(await fileThumbnail('/work/p/docs/spec.pdf', roots, 'linux')).toBeNull();
  });
});
