import { describe, expect, it } from 'vitest';
import { fileParts, projectRelative, shortFolder, tildePath } from './paths';

describe('projectRelative', () => {
  it('strips the project root from an absolute path', () => {
    expect(projectRelative('/Users/r/site', '/Users/r/site/src/a.ts')).toBe('src/a.ts');
    expect(projectRelative('/Users/r/site/', '/Users/r/site/a.ts')).toBe('a.ts');
  });
  it('treats /tmp and /private/tmp as the same folder (macOS symlink)', () => {
    expect(projectRelative('/tmp/idx/chat-1', '/private/tmp/idx/chat-1/greet.js')).toBe('greet.js');
    expect(projectRelative('/private/tmp/idx/chat-1', '/tmp/idx/chat-1/greet.js')).toBe('greet.js');
    expect(projectRelative('/var/folders/x/p', '/private/var/folders/x/p/a.md')).toBe('a.md');
  });
  it('leaves relative paths and paths outside the project alone', () => {
    expect(projectRelative('/Users/r/site', 'src/a.ts')).toBe('src/a.ts');
    expect(projectRelative('/Users/r/site', './src/a.ts')).toBe('src/a.ts');
    expect(projectRelative('/Users/r/site', '/Users/r/other/a.ts')).toBe('/Users/r/other/a.ts');
    expect(projectRelative('/Users/r/site', '/Users/r/site-2/a.ts')).toBe('/Users/r/site-2/a.ts');
    expect(projectRelative('', '/x/a.ts')).toBe('/x/a.ts');
  });
});

describe('ticket 632: a changed file as a row reads it', () => {
  it('home shows as ~, a long folder is cut in the middle, the file name comes first', () => {
    expect(tildePath('/Users/someone/Library/Caches/x/work/a.html')).toBe('~/Library/Caches/x/work/a.html');
    expect(tildePath('/home/dev/x')).toBe('~/x');
    expect(tildePath('/opt/x')).toBe('/opt/x');
    expect(fileParts('/Users/someone/Library/Caches/x/work/a.html', '…')).toEqual({ name: 'a.html', dir: '~/…/x/work' });
    expect(fileParts('src/a/b.ts', '…')).toEqual({ name: 'b.ts', dir: 'src/a' });
    expect(fileParts('apps/renderer/src/chat/ToolStep.tsx', '…')).toEqual({ name: 'ToolStep.tsx', dir: '…/src/chat' });
    expect(fileParts('src/a/b/c/d.ts', '…')).toEqual({ name: 'd.ts', dir: '…/b/c' });
    expect(fileParts('README.md', '…')).toEqual({ name: 'README.md', dir: '' });
    expect(fileParts('/tmp/x.md', '…')).toEqual({ name: 'x.md', dir: '/tmp' });
    expect(fileParts('/x.md', '…')).toEqual({ name: 'x.md', dir: '/' });
    expect(shortFolder('~/work', '…')).toBe('~/work');
  });
});
