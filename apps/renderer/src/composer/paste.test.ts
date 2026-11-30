import { describe, expect, it } from 'vitest';
import { COMPOSER, PASTE_CHIP } from '#config';
import { classifyPaste, composeMessage, fenceFor, foldedLongText, pastedPaths, pasteSummary, splitSentText, spliceText } from './paste';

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
    // A blank line after the last line of text is a line. One trailing newline is not (lineCount already drops that).
    expect(pasteSummary('a\n\n')).toEqual({ lines: 2, preview: 'a' });
    expect(pasteSummary('hello\nworld\n\n')).toEqual({ lines: 3, preview: 'hello' });
    expect(pasteSummary('x'.repeat(COMPOSER.pastePreviewChars + 5)).preview.endsWith('…')).toBe(true);
    expect(spliceText('hello world', 6, 11, 'there')).toEqual({ text: 'hello there', caret: 11 });
  });
});

describe('IDX-346 splitSentText: the inverse of composeMessage', () => {
  const code = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
  it('typed text + one block, two blocks, and a block with no typed text', () => {
    const one = splitSentText(composeMessage('why does this fail?', [{ text: code }]));
    expect(one?.body).toBe('why does this fail?');
    expect(one?.blocks).toHaveLength(1);
    expect(one?.blocks[0]).toMatchObject({ text: code, lines: 30, preview: 'line 0' });
    const two = splitSentText(composeMessage('', [{ text: 'a\nb' }, { text: 'c' }]));
    expect(two?.body).toBe('');
    expect(two?.blocks.map((b) => b.text)).toEqual(['a\nb', 'c']);
  });
  it('code with its own fences stays whole, and the text is not altered (the agent got it in full)', () => {
    const tricky = 'before\n```js\nconst a = 1;\n```\nafter\n';
    const split = splitSentText(composeMessage('look', [{ text: tricky }]));
    expect(split?.blocks[0]?.text).toBe(tricky.replace(/\n$/, ''));
  });
  it('plain messages and a typed mention of the words are left alone; a tail after the blocks is kept', () => {
    expect(splitSentText('hello')).toBeNull();
    expect(splitSentText('I pasted text earlier')).toBeNull();
    // Whatever follows the last block (the host's own lines) is the tail, shown after the chips.
    expect(splitSentText('Pasted text:\n```\nx\n```\n\n@/a/b.pdf')?.tail).toBe('@/a/b.pdf');
  });
});

describe('IDX-346 foldedLongText', () => {
  it('short and dictated-paragraph messages are not folded; a long one shows its first lines', () => {
    expect(foldedLongText('hello')).toBeNull();
    expect(foldedLongText('word '.repeat(COMPOSER.pasteInlineMaxChars / 5 - 1))).toBeNull();
    const long = Array.from({ length: 40 }, (_, i) => `row ${i}`).join('\n');
    const f = foldedLongText(long);
    expect(f?.lines).toBe(40);
    expect(f?.shown.split('\n')).toHaveLength(PASTE_CHIP.fold.previewLines);
    expect(foldedLongText(Array.from({ length: COMPOSER.userFoldLines }, (_, i) => `row ${i}`).join('\n'))).toBeNull();
    expect(foldedLongText(Array.from({ length: COMPOSER.userFoldLines + 1 }, (_, i) => `row ${i}`).join('\n'))?.lines).toBe(COMPOSER.userFoldLines + 1);
    expect(foldedLongText('x'.repeat(COMPOSER.pasteInlineMaxChars + 1))?.shown.length).toBeLessThanOrEqual(PASTE_CHIP.fold.previewChars + 1);
  });
});
