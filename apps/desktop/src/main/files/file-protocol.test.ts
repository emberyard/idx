import { describe, expect, it } from 'vitest';
import { toIdxFileUrl } from '../../shared/file-url';
import { contentTypeFor, isInsideRoots, parseIdxFileUrl, parseRange, planFileResponse } from './file-protocol';

describe('idx-file urls', () => {
  it('round-trips absolute paths with spaces and unicode', () => {
    for (const p of ['/Users/r/a b.png', '/tmp/ü/#1?.pdf']) expect(parseIdxFileUrl(toIdxFileUrl(p))).toBe(p);
  });
  it('rejects other hosts, relative or traversing paths and NUL bytes', () => {
    expect(parseIdxFileUrl('idx-file://evil/etc/passwd')).toBeNull();
    expect(parseIdxFileUrl('https://local/etc/passwd')).toBeNull();
    expect(parseIdxFileUrl('idx-file://local/a/%2e%2e/b') ?? '').not.toContain('..');
    expect(parseIdxFileUrl('idx-file://local/a%2F..%2F..%2Fetc%2Fpasswd')).toBeNull();
    expect(parseIdxFileUrl('idx-file://local/a%00b')).toBeNull();
    expect(parseIdxFileUrl('not a url')).toBeNull();
  });
});

describe('isInsideRoots', () => {
  const roots = ['/Users/r/code/app', '/Users/r/Desktop'];
  it('allows files inside a root', () => {
    expect(isInsideRoots('/Users/r/code/app/src/a.png', roots)).toBe(true);
    expect(isInsideRoots('/Users/r/Desktop/Shot.png', roots)).toBe(true);
  });
  it('rejects siblings with a shared prefix, parents, the root itself and escapes', () => {
    expect(isInsideRoots('/Users/r/code/app-secrets/a.png', roots)).toBe(false);
    expect(isInsideRoots('/Users/r/code/a.png', roots)).toBe(false);
    expect(isInsideRoots('/Users/r/code/app', roots)).toBe(false);
    expect(isInsideRoots('/Users/r/code/app/../../.ssh/id_rsa', roots)).toBe(false);
    expect(isInsideRoots('relative/a.png', roots)).toBe(false);
    expect(isInsideRoots('/etc/passwd', [])).toBe(false);
  });
});

describe('contentTypeFor', () => {
  it('maps previewable types and refuses the rest', () => {
    expect(contentTypeFor('/a/B.PNG')).toBe('image/png');
    expect(contentTypeFor('/a/v.mp4')).toBe('video/mp4');
    expect(contentTypeFor('/a/d.pdf')).toBe('application/pdf');
    expect(contentTypeFor('/a/x.html')).toBeNull();
    expect(contentTypeFor('/a/noext')).toBeNull();
  });
});

describe('parseRange', () => {
  it('parses single byte ranges', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=900-', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=0-5000', 1000)).toEqual({ start: 0, end: 999 });
  });
  it('null when absent, invalid when unsatisfiable or multi-range', () => {
    expect(parseRange(null, 10)).toBeNull();
    expect(parseRange('bytes=20-30', 10)).toBe('invalid');
    expect(parseRange('bytes=5-2', 10)).toBe('invalid');
    expect(parseRange('bytes=0-1,4-5', 10)).toBe('invalid');
    expect(parseRange('items=0-1', 10)).toBe('invalid');
  });
});

describe('planFileResponse', () => {
  const files: Record<string, { isFile: boolean; size: number }> = {
    '/root/a.mp4': { isFile: true, size: 1000 },
    '/root/dir.png': { isFile: false, size: 0 },
    '/root/link.png': { isFile: true, size: 10 },
    '/etc/secret.png': { isFile: true, size: 10 },
    '/root/page.html': { isFile: true, size: 10 },
  };
  const deps = {
    roots: async () => ['/root'],
    realpath: async (p: string) => {
      if (p === '/root/link.png') return '/etc/secret.png'; // symlink escaping the root
      if (p === '/root/disguised.png') return '/root/page.html'; // in-root link to active content
      if (p === '/root/clip') return '/root/a.mp4'; // extensionless link to a video
      if (!(p in files)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return p;
    },
    stat: async (p: string) => files[p]!,
  };
  const plan = (url: string, range: string | null = null) => planFileResponse({ url, rangeHeader: range, ...deps });

  it('serves an allowed file whole, with type and length', async () => {
    expect(await plan(toIdxFileUrl('/root/a.mp4'))).toEqual({
      status: 200, path: '/root/a.mp4', range: { start: 0, end: 999 },
      headers: expect.objectContaining({ 'Content-Type': 'video/mp4', 'Content-Length': '1000', 'Accept-Ranges': 'bytes' }),
    });
  });
  it('serves byte ranges with 206', async () => {
    const r = await plan(toIdxFileUrl('/root/a.mp4'), 'bytes=100-199');
    expect(r).toMatchObject({ status: 206, range: { start: 100, end: 199 }, headers: { 'Content-Range': 'bytes 100-199/1000', 'Content-Length': '100' } });
    expect((await plan(toIdxFileUrl('/root/a.mp4'), 'bytes=5000-')).status).toBe(416);
  });
  it('403 outside the allowlist, for symlink escapes, directories and non-preview types', async () => {
    expect((await plan(toIdxFileUrl('/etc/secret.png'))).status).toBe(403);
    expect((await plan(toIdxFileUrl('/root/link.png'))).status).toBe(403);
    expect((await plan(toIdxFileUrl('/root/dir.png'))).status).toBe(403);
    expect((await plan('idx-file://evil/root/a.mp4')).status).toBe(403);
  });
  it('ticket 224 root cause: a picture outside the served folders (macOS screenshot temp dir, the CLI\'s own /private/tmp images) is refused, so attaching must copy it into one', async () => {
    const tmp = '/private/var/folders/ab/T/TemporaryItems/NSIRD_screencaptureui_x/Screenshot 2026-10-14 at 8.43.11\u202fPM.png';
    const cli = '/private/tmp/claude-501/-Users-r-proj/sess/images/1.png';
    const both = { ...deps, roots: async () => ['/root'], realpath: async (p: string) => p, stat: async () => ({ isFile: true, size: 5 }) };
    expect((await planFileResponse({ url: toIdxFileUrl(tmp), rangeHeader: null, ...both })).status).toBe(403);
    expect((await planFileResponse({ url: toIdxFileUrl(cli), rangeHeader: null, ...both })).status).toBe(403);
    // the copy under the app folder, same odd name, is served
    const stored = '/root/screenshots/ab12cd/Screenshot 2026-10-14 at 8.43.11\u202fPM (2).png';
    const ok = await planFileResponse({ url: toIdxFileUrl(stored), rangeHeader: null, ...both });
    expect(ok).toMatchObject({ status: 200, path: stored, headers: { 'Content-Type': 'image/png' } });
    expect(parseIdxFileUrl(toIdxFileUrl(stored))).toBe(stored);
  });
  it('a file that vanishes or cannot be read between the check and the read answers 404 / 403 (never a hung request)', async () => {
    const vanish = (code: string) => planFileResponse({ url: toIdxFileUrl('/root/a.mp4'), rangeHeader: null, ...deps, stat: async () => { throw Object.assign(new Error(code), { code }); } });
    expect((await vanish('ENOENT')).status).toBe(404);
    expect((await vanish('EPERM')).status).toBe(403);
  });
  it('404 for a missing file', async () => {
    expect((await plan(toIdxFileUrl('/root/gone.png'))).status).toBe(404);
  });

  it('content type follows the resolved file, not the requested name', async () => {
    expect((await plan(toIdxFileUrl('/root/disguised.png'))).status).toBe(403);
    expect(await plan(toIdxFileUrl('/root/clip'))).toMatchObject({ status: 200, path: '/root/a.mp4', headers: { 'Content-Type': 'video/mp4' } });
  });
});
