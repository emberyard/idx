import { describe, expect, it } from 'vitest';
import { findLinksInText } from '../chat/linkDetect';
import { isRawAddress, readablePage, smartLink } from './smartLink';

describe('smart links: each kind', () => {
  it('GitHub pull request, issue, commit, branch, file with lines, repository', () => {
    expect(smartLink('https://github.com/emberyard/idx/pull/1162')).toMatchObject({ kind: 'pr', label: 'idx#1162' });
    expect(smartLink('https://github.com/emberyard/idx/issues/38')).toMatchObject({ kind: 'issue', label: 'idx#38' });
    expect(smartLink('https://github.com/emberyard/idx/commit/7da61db42abcdef')).toMatchObject({ kind: 'commit', label: 'idx@7da61db' });
    expect(smartLink('https://github.com/emberyard/idx/tree/feat/thread-r2')).toMatchObject({ kind: 'branch', label: 'idx:feat/thread-r2' });
    expect(smartLink('https://github.com/emberyard/idx/blob/dev/apps/renderer/src/chat/WorkRow.tsx#L71-L72')).toMatchObject({ kind: 'code', label: 'WorkRow.tsx · L71–72' });
    expect(smartLink('https://github.com/emberyard/idx')).toMatchObject({ kind: 'repo', label: 'emberyard/idx' });
  });
  it('Jira issue by browse link and by board link', () => {
    expect(smartLink('https://acme.atlassian.net/browse/IDX-1247')).toMatchObject({ kind: 'ticket', label: 'IDX-1247' });
    expect(smartLink('https://acme.atlassian.net/jira/software/projects/IDX/boards/1?selectedIssue=IDX-12')).toMatchObject({ kind: 'ticket', label: 'IDX-12' });
  });
  it('any other page reads as site › page, never the raw address', () => {
    expect(smartLink('https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_box_alignment/Box_alignment_in_grid_layout#aligning_items')?.label)
      .toBe('developer.mozilla.org › Box alignment in grid layout');
    expect(smartLink('https://www.example.com/')?.label).toBe('example.com');
    expect(smartLink('https://example.com/docs/index.html')?.label).toBe('example.com › Docs');
    expect(readablePage('a'.repeat(80)).length).toBeLessThanOrEqual(44);
  });
  it('only a link whose words are its own address is shortened', () => {
    expect(isRawAddress('https://example.com/a', 'https://example.com/a')).toBe(true);
    expect(isRawAddress('example.com/a', 'https://example.com/a/')).toBe(true);
    expect(isRawAddress('the docs', 'https://example.com/a')).toBe(false);
  });
});

describe('smart links: look-alikes that must not become links', () => {
  it('not web addresses', () => {
    for (const s of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com/x', 'IDX-1247', '#1162', 'not a url']) expect(smartLink(s)).toBeNull();
  });
  it('IDX-1715: a SHA-256 commit id (64 hex) is a commit, shown short; a 65-hex or 6-hex id is not', () => {
    const sha256 = 'a1b2c3d4'.repeat(8);
    expect(smartLink(`https://github.com/emberyard/idx/commit/${sha256}`)).toMatchObject({ kind: 'commit', label: 'idx@a1b2c3d' });
    expect(smartLink(`https://github.com/emberyard/idx/commit/${sha256.toUpperCase()}`)).toMatchObject({ kind: 'commit' });
    expect(smartLink(`https://github.com/emberyard/idx/commit/${'a'.repeat(40)}`)).toMatchObject({ kind: 'commit' });
    expect(smartLink(`https://github.com/emberyard/idx/commit/${sha256}a`)).toMatchObject({ kind: 'web' });
    expect(smartLink('https://github.com/emberyard/idx/commit/abcdef')).toMatchObject({ kind: 'web' });
  });
  it('a GitHub path that is not an issue, PR, commit or branch is a plain page', () => {
    expect(smartLink('https://github.com/emberyard/idx/pull/abc')).toMatchObject({ kind: 'web' });
    expect(smartLink('https://github.com/emberyard/idx/commit/xyz')).toMatchObject({ kind: 'web' });
  });
  it('a Jira host without an issue key, or a key on another site, is a plain page', () => {
    expect(smartLink('https://acme.atlassian.net/wiki/spaces/IDX')).toMatchObject({ kind: 'web' });
    expect(smartLink('https://example.com/browse/IDX-1')).toMatchObject({ kind: 'web' });
  });
  it('owner/repo#123 in prose is a GitHub link; a lone #123, a colour, a heading mark, a fraction and a path are not', () => {
    const web = (t: string) => findLinksInText(t, 'prose').filter((h) => h.kind === 'web').map((h) => h.value);
    expect(web('Fixed in emberyard/idx#1162 yesterday.')).toEqual(['https://github.com/emberyard/idx/issues/1162']);
    for (const t of ['See #1162 for details.', 'Use colour #1a2b3c here.', 'Step 1/2#3 is odd', 'path a/b#c', 'see apps/renderer/src#12x', 'email me at a@b.com#1']) expect(web(t)).toEqual([]);
  });
  it('inside code, owner/repo#123 is left alone', () => {
    expect(findLinksInText('emberyard/idx#1162', 'code').filter((h) => h.kind === 'web')).toEqual([]);
  });
});
