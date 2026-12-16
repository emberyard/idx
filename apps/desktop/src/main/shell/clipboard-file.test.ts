import { describe, expect, it } from 'vitest';
import { copyFileToClipboard, type ClipboardEntries, type ClipboardFileDeps } from './clipboard-file';

const deps = (o: Partial<ClipboardFileDeps> = {}): ClipboardFileDeps & { written: ClipboardEntries[] } => {
  const written: ClipboardEntries[] = [];
  return { written, isFile: async () => true, readPng: async () => Buffer.from([1, 2, 3]), write: async (e) => { written.push(e); }, ...o };
};

describe('IDX-1764 copyFileToClipboard', () => {
  it('a picture goes to the clipboard as an image', async () => {
    const d = deps();
    expect(await copyFileToClipboard(d, '/data/screenshots/a.png', 'image')).toEqual({ ok: true });
    expect(d.written).toEqual([{ 'image/png': Buffer.from([1, 2, 3]) }]);
  });
  it('a file goes as a file reference (the file URL, spaces encoded)', async () => {
    const d = deps();
    expect(await copyFileToClipboard(d, '/Users/x/Spec Doc.pdf', 'file')).toEqual({ ok: true });
    expect(d.written).toEqual([{ 'text/uri-list': 'file:///Users/x/Spec%20Doc.pdf' }]);
  });
  it('a missing file, a folder and a picture that cannot be decoded are refused and nothing is written', async () => {
    const a = deps({ isFile: async () => null });
    expect(await copyFileToClipboard(a, '/gone.png', 'image')).toEqual({ ok: false, reason: 'missing' });
    const b = deps({ isFile: async () => false });
    expect(await copyFileToClipboard(b, '/dir', 'file')).toEqual({ ok: false, reason: 'not-a-file' });
    const c = deps({ readPng: async () => null });
    expect(await copyFileToClipboard(c, '/bad.png', 'image')).toEqual({ ok: false, reason: 'unreadable-image' });
    expect([...a.written, ...b.written, ...c.written]).toEqual([]);
  });
});
