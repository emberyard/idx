import { describe, expect, it } from 'vitest';
import { COMPOSER } from '#config';
import { classifyPaste, composeMessage, fenceFor, pastedPaths, pasteSummary, spliceText } from './paste';

describe('classifyPaste', () => {
  it('short text and a long dictated paragraph stay inline; many lines become a chip', () => {
    expect(classifyPaste('hello world')).toEqual({ kind: 'inline' });
    expect(classifyPaste('word '.repeat(COMPOSER.pasteInlineMaxChars / 5 - 1))).toEqual({ kind: 'inline' });
    expect(classifyPaste('x'.repeat(COMPOSER.pasteInlineMaxChars + 1))).toEqual({ kind: 'text' });
    expect(classifyPaste('a\n'.repeat(COMPOSER.pasteInlineMaxLines + 1))).toEqual({ kind: 'text' });
    // A trailing newline (terminal / editor copies) is not an extra line.
    expect(classifyPaste('a\n'.repeat(COMPOSER.pasteInlineMaxLines))).toEqual({ kind: 'inline' });
  });
  it('absolute paths, quoted paths, Terminal-escaped spaces and file URLs are paths', () => {
    expect(pastedPaths('/Users/r/a.png')).toEqual(['/Users/r/a.png']);
    expect(pastedPaths("'/Users/r/my file.png'\n/Users/r/My\\ Doc.pdf\nfile:///tmp/a%20b.txt\n")).toEqual(['/Users/r/my file.png', '/Users/r/My Doc.pdf', '/tmp/a b.txt']);
    expect(classifyPaste('/a/b\n/a/b')).toEqual({ kind: 'paths', paths: ['/a/b'] });
  });
  it('anything else is not a path list', () => {
    expect(pastedPaths('see /Users/r/a.png')).toBeNull();
    expect(pastedPaths('/')).toBeNull();
    expect(pastedPaths('// a comment')).toBeNull();
    expect(pastedPaths('')).toBeNull();
    expect(pastedPaths('/a\n'.repeat(COMPOSER.pastePathsMaxLines + 1))).toBeNull();
  });
});

describe('composeMessage', () => {
  it('keeps code verbatim inside a fence longer than any backtick run in it', () => {
    expect(fenceFor('no ticks')).toBe('```');
    expect(fenceFor('has ```js fences```')).toBe('````');
    const code = '  def f():\n\treturn 1\n';
    expect(composeMessage('fix', [{ text: code }])).toBe('fix\n\nPasted text:\n```\n  def f():\n\treturn 1\n```');
    expect(composeMessage('', [{ text: 'a' }, { text: 'b' }])).toBe('Pasted text 1:\n```\na\n```\n\nPasted text 2:\n```\nb\n```');
    expect(composeMessage('plain', [])).toBe('plain');
  });
  it('summary and splice', () => {
    expect(pasteSummary('\n  first line\nsecond\n')).toEqual({ lines: 3, preview: 'first line' });
    expect(pasteSummary('x'.repeat(COMPOSER.pastePreviewChars + 5)).preview.endsWith('…')).toBe(true);
    expect(spliceText('hello world', 6, 11, 'there')).toEqual({ text: 'hello there', caret: 11 });
  });
});
