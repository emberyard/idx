import { describe, expect, it } from 'vitest';
import { pathFromDiffChunk } from '../src/git/git-service.js';

describe('pathFromDiffChunk', () => {
  it('strips the trailing tab git adds after a path that contains a space', () => {
    expect(pathFromDiffChunk('+++ b/my file.txt\t\n')).toBe('my file.txt');
  });

  it('unquotes a C-style path', () => {
    expect(pathFromDiffChunk('+++ "b/quote\\"name.txt"\n')).toBe('quote"name.txt');
  });

  it('uses the new path when the old side is /dev/null, and the old path when the file was deleted', () => {
    expect(pathFromDiffChunk('--- /dev/null\n+++ b/new.txt\n')).toBe('new.txt');
    expect(pathFromDiffChunk('--- a/gone.txt\n+++ /dev/null\n')).toBe('gone.txt');
  });
});
