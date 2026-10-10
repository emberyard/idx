import { describe, expect, it } from 'vitest';
import { projectRelative } from './paths';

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
