import { describe, expect, it } from 'vitest';
import { fileHref, fileOpenTarget, findPathsInText, insideProject, linkTarget, looksLikeFilePath, resolveMentioned, sentFiles } from './links';

describe('linkTarget (IDX-151)', () => {
  it('web, mail, file and relative paths; everything else blocked', () => {
    expect(linkTarget('https://claude.ai/artifact/abc')).toEqual({ kind: 'web', url: 'https://claude.ai/artifact/abc' });
    expect(linkTarget('HTTP://Example.com/a')).toEqual({ kind: 'web', url: 'HTTP://Example.com/a' });
    expect(linkTarget('mailto:a@b.co')).toEqual({ kind: 'mail', url: 'mailto:a@b.co' });
    expect(linkTarget('file:///Users/r/a%20b.html')).toEqual({ kind: 'file', path: '/Users/r/a b.html' });
    expect(linkTarget('docs/spec.md#top')).toEqual({ kind: 'file', path: 'docs/spec.md' });
    for (const bad of ['javascript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', 'vscode://x', 'file://evil.com/x.html', '#anchor', '', undefined]) {
      expect(linkTarget(bad), String(bad)).toEqual({ kind: 'blocked' });
    }
  });
});

describe('looksLikeFilePath (IDX-152, conservative)', () => {
  it('accepts path shapes with a known extension', () => {
    for (const p of ['design/fitness-screens-v0.html', 'card-top.png', '/Users/r/x/report.md', './src/a.ts', '../b/c.json', 'packages/protocol/src/config.ts']) {
      expect(looksLikeFilePath(p), p).toBe(true);
    }
  });
  it('rejects words, versions, URLs, globs, home paths and unknown extensions', () => {
    for (const p of ['v0.1.16', '1.2.3', 'e.g.', 'window.open', 'foo()', 'https://a.com/x.html', '~/x.md', '*.ts', 'a b.md', '.json', 'node_modules', 'a//b.ts', 'src/../x.ts', 'x.exe']) {
      expect(looksLikeFilePath(p), p).toBe(false);
    }
  });
  it('spaces only in an absolute path in inline code', () => {
    expect(looksLikeFilePath('/Users/r/Library/Application Support/x/a.png', true)).toBe(true);
    expect(looksLikeFilePath('/Users/r/Library/Application Support/x/a.png')).toBe(false);
    expect(looksLikeFilePath('my file.png', true)).toBe(false);
  });
});

describe('findPathsInText', () => {
  it('finds paths in prose, drops sentence punctuation, needs a folder for code files', () => {
    const t = 'Open design/fitness-screens-v0.html, then card-top.png. Edit index.ts and src/app.ts; see v0.1.16.';
    expect(findPathsInText(t).map((h) => h.path)).toEqual(['design/fitness-screens-v0.html', 'card-top.png', 'src/app.ts']);
    const h = findPathsInText('see /tmp/x/a.md now')[0]!;
    expect('see /tmp/x/a.md now'.slice(h.start, h.end)).toBe('/tmp/x/a.md');
  });
});

describe('resolving and where a file opens', () => {
  it('relative to the project; /private/tmp is /tmp', () => {
    expect(resolveMentioned('/p/', 'a/./b/../c.md')).toBe('/p/a/c.md');
    expect(resolveMentioned('/p', '/abs/x.png')).toBe('/abs/x.png');
    expect(insideProject('/tmp/p', '/private/tmp/p/a.png')).toBe('a.png');
    expect(insideProject('/p', '/other/a.png')).toBeNull();
    expect(insideProject('/p', '/p')).toBeNull();
  });
  it('HTML and outside-project files go to the Browser panel as file://; project files to the Files viewer', () => {
    expect(fileOpenTarget('/p', '/p/design/a.html')).toEqual({ kind: 'browser', url: 'file:///p/design/a.html' });
    expect(fileOpenTarget('/p', '/p/card-top.png')).toEqual({ kind: 'files', rel: 'card-top.png' });
    expect(fileOpenTarget('/p', '/tmp/s/shot.png')).toEqual({ kind: 'browser', url: 'file:///tmp/s/shot.png' });
    expect(fileHref('/a b/#1.html')).toBe('file:///a%20b/%231.html');
  });
});

describe('sentFiles (the CLI SendUserFile input)', () => {
  it('reads files, caption and display as the CLI 0.3.296 sends them', () => {
    // Shape from a real transcript: tool_use input of SendUserFile.
    const input = { files: ['/private/tmp/s/assay-mockup-v1.png'], status: 'normal', display: 'render', caption: 'Assay console' };
    expect(sentFiles(input)).toEqual({ files: ['/private/tmp/s/assay-mockup-v1.png'], caption: 'Assay console', display: 'render' });
    expect(sentFiles({ files: 'report.md', status: 'proactive' })).toEqual({ files: ['report.md'], caption: null, display: null });
    expect(sentFiles({ files: [] })).toBeNull();
    expect(sentFiles(null)).toBeNull();
  });
});
