import { describe, expect, it } from 'vitest';
import { APP_ENTRY_URL, isAppEntryUrl, planAppFile, storageToCopy } from './plan';

/** IDX-1336: the packaged app's own UI over idx-app://, never file://. Pure planner: a fake file system. */
const ROOT = '/R/renderer';
const files = new Set([`${ROOT}/index.html`, `${ROOT}/assets/main.js`, `${ROOT}/assets/x.wasm`, `${ROOT}/.secret`]);
const links: Record<string, string> = { [`${ROOT}/assets/link.js`]: '/etc/hosts' };
const fs = {
  realpath: async (p: string) => { if (links[p]) return links[p]!; if (p === ROOT || files.has(p) || p === '/etc/hosts') return p; throw new Error('ENOENT'); },
  isFile: async (p: string) => files.has(p) || p === '/etc/hosts',
};
const plan = (url: string, method = 'GET') => planAppFile({ method, url, root: ROOT, ...fs });

describe('idx-app scheme', () => {
  it('serves the built renderer files with their types and nosniff; / is the index', async () => {
    expect(await plan(APP_ENTRY_URL)).toMatchObject({ status: 200, path: `${ROOT}/index.html`, headers: { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff' } });
    expect(await plan('idx-app://app/')).toMatchObject({ status: 200, path: `${ROOT}/index.html` });
    expect(await plan('idx-app://app/assets/main.js?v=1')).toMatchObject({ status: 200, headers: { 'content-type': 'text/javascript; charset=utf-8' } });
    expect(await plan('idx-app://app/assets/x.wasm')).toMatchObject({ headers: { 'content-type': 'application/wasm' } });
  });
  it('refuses anything outside the renderer folder: .., encoded .., dot files, a symlink out, another host, non-GET', async () => {
    for (const u of ['idx-app://app/../../etc/hosts', 'idx-app://app/%2e%2e/%2e%2e/etc/hosts', 'idx-app://app/assets/%2e%2e%2f%2e%2e%2fetc/hosts', 'idx-app://app/.secret', 'idx-app://app/assets/link.js', 'idx-app://other/index.html', 'idx-app://app/missing.js', 'idx-app://app/a%5c..%5cb']) {
      expect((await plan(u)).status, u).toBe(404);
    }
    expect((await plan(APP_ENTRY_URL, 'POST')).status).toBe(405);
  });
  it('the migration page is an empty page with no script, from memory', async () => {
    const p = await plan('idx-app://app/origin-migrate.html');
    expect(p).toMatchObject({ status: 200, headers: { 'content-security-policy': "default-src 'none'" } });
    expect(p.inline).not.toMatch(/<script/i);
    expect(p.path).toBeUndefined();
  });
  it('the trusted page is exactly the entry', () => {
    expect(isAppEntryUrl('idx-app://app/index.html#/c/1')).toBe(true);
    expect(isAppEntryUrl('idx-app://app/origin-migrate.html')).toBe(false);
    expect(isAppEntryUrl('file:///R/renderer/index.html')).toBe(false);
  });
  it('storage copy: only keys the new origin lacks; nothing already there is overwritten', () => {
    expect(storageToCopy({ 'idx.prefs': 'old', 'idx.theme': 'dark' }, { 'idx.prefs': 'new' })).toEqual({ 'idx.theme': 'dark' });
    expect(storageToCopy({}, {})).toEqual({});
  });
});
