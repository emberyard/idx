import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { agentPathInside, isSafeId, isSafeSegment, joinInside, safeLinkTarget } from '../src/safe-path.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (p: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), `IDX-1366-${p}-`))); dirs.push(d); return d; };

describe('IDX-1366 shared path guard', () => {
  it('agentPathInside: inside files, new folders and inside links pass; links out, dangling links, `..`, NUL and relative paths do not', () => {
    const root = tmp('root');
    const out = tmp('out');
    const extra = tmp('extra');
    mkdirSync(join(root, 'a'));
    writeFileSync(join(root, 'a', 'f.txt'), 'x');
    symlinkSync(join(root, 'a', 'f.txt'), join(root, 'alias.txt'));
    symlinkSync(out, join(root, 'out-dir'));
    symlinkSync(join(out, 'nope.txt'), join(root, 'dangling'));
    expect(agentPathInside([root], join(root, 'a', 'f.txt'))).toBe(join(root, 'a', 'f.txt'));
    expect(agentPathInside([root], join(root, 'new', 'deep', 'g.txt'))).toBe(join(root, 'new', 'deep', 'g.txt'));
    expect(agentPathInside([root], join(root, 'alias.txt'))).toBe(join(root, 'a', 'f.txt'));
    expect(agentPathInside([root, extra], join(extra, 'x.md'))).toBe(join(extra, 'x.md'));
    for (const bad of [join(root, 'out-dir', 'x'), join(root, 'dangling'), `${root}/../x`, root, out, 'rel/x', `${root}/a\0b`, '']) {
      expect(agentPathInside([root], bad), bad).toBeNull();
    }
    expect(agentPathInside([], join(root, 'a', 'f.txt'))).toBeNull();
  });
  it('isSafeId / isSafeSegment / joinInside', () => {
    for (const ok of ['session_abc', '81daf9f6-1111-2222-3333-444455556666', 'a.b']) expect(isSafeId(ok), ok).toBe(true);
    for (const bad of ['', '.', '..', '../x', '/abs', 'a/b', 'a\\b', 'a\0b', '%2e%2e', 'x'.repeat(201), ' a', 7]) expect(isSafeId(bad), String(bad)).toBe(false);
    for (const ok of ['my project', 'slug-1', '.hidden']) expect(isSafeSegment(ok), ok).toBe(true);
    for (const bad of ['', '.', '..', 'a/b', 'a\\b', 'a\0b', 'x'.repeat(256), null]) expect(isSafeSegment(bad), String(bad)).toBe(false);
    expect(joinInside('/r', 'a', 'b')).toBe('/r/a/b');
    expect(joinInside('/r', '..', 'x')).toBeNull();
    expect(joinInside('/r', '/etc')).toBeNull();
    expect(joinInside('/r', '')).toBeNull();
  });
});

describe('IDX-1366 review P-4/P-5 safeLinkTarget', () => {
  const home = '/Users/me';
  const code = '/Users/me/code';
  it('offers links to other code: an external drive, another code folder, a synced drive', () => {
    for (const ok of ['/Volumes/Ext/extproj', '/Volumes/Ext', '/Users/me/work/other', '/Users/me/code-archive/p', '/Users/me/Library/CloudStorage/Dropbox/docs',
      '/Users/me/Library/Mobile Documents/com~apple~CloudDocs/notes', '/Users/me/code/sibling', '/srv/repos/x', '/Users/other/shared']) {
      expect(safeLinkTarget(ok, [code], home), ok).toBe(true);
    }
  });
  it('refuses /, home, anything at or above the guarded folder, system roots, /Volumes, hidden and app-data home folders', () => {
    for (const bad of ['/', '/Users', home, code, '/System/Library', '/Library/Keychains', '/private/etc', '/etc', '/usr/local/bin', '/bin', '/sbin', '/var/db',
      '/dev', '/cores', '/opt/homebrew', '/Applications/IDX.app', '/Volumes', '/Users/me/.ssh', '/Users/me/.gemini/tmp', '/Users/me/.claude',
      '/Users/me/Library', '/Users/me/Library/Application Support/IDX', '/Users/me/Library/Mobile Documents/com~apple~mail', '/Users/me/Library/CloudStorage',
      '/Users/me/Documents/x', '/Users/me/Desktop', '/Users/me/Downloads/a', 'relative/x', '']) {
      expect(safeLinkTarget(bad, [code], home), bad).toBe(false);
    }
  });
});
