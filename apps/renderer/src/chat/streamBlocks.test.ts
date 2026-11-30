import { describe, expect, it } from 'vitest';
import { hidePartialLink, splitStreamBlocks } from './streamBlocks';

describe('splitStreamBlocks', () => {
  it('closes blocks at blank lines; the last block stays the tail', () => {
    expect(splitStreamBlocks('# Title\n\nFirst para.\n\nSecond pa')).toEqual({ done: ['# Title', 'First para.'], tail: 'Second pa', tailInFence: false });
  });
  it('a trailing blank line closes the block only once more text follows', () => {
    expect(splitStreamBlocks('One.\n\n')).toEqual({ done: ['One.'], tail: '', tailInFence: false });
    expect(splitStreamBlocks('One.\n')).toEqual({ done: [], tail: 'One.\n', tailInFence: false });
  });
  it('never splits inside a code fence, and reports an open fence in the tail', () => {
    const open = splitStreamBlocks('Intro.\n\n```ts\nconst a = 1;\n\nconst b = 2;');
    expect(open).toEqual({ done: ['Intro.'], tail: '```ts\nconst a = 1;\n\nconst b = 2;', tailInFence: true });
    const closed = splitStreamBlocks('```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter');
    expect(closed).toEqual({ done: ['```ts\nconst a = 1;\n\nconst b = 2;\n```'], tail: 'After', tailInFence: false });
    expect(splitStreamBlocks('~~~\n```\nx\n\n~~~\n\nz').done).toEqual(['~~~\n```\nx\n\n~~~']);
  });
  it('a shorter fence, or a fence line with an info string, does not close a longer fence', () => {
    const text = '````\n```\ninside\n\nstill\n````\n\nAfter';
    expect(splitStreamBlocks(text)).toEqual({
      done: ['````\n```\ninside\n\nstill\n````'],
      tail: 'After',
      tailInFence: false,
    });
    const info = '```\n```js\nconst a = 1;\n\nstill\n```\n\nAfter';
    expect(splitStreamBlocks(info)).toEqual({
      done: ['```\n```js\nconst a = 1;\n\nstill\n```'],
      tail: 'After',
      tailInFence: false,
    });
  });
  it('the last backtick of a closing fence drops the open-fence flag before the next newline', () => {
    const growth = { text: '', done: [] as string[], tail: '', tailInFence: false };
    const open = splitStreamBlocks('```\ncode\n``', growth);
    expect(open.tailInFence).toBe(true);
    const closed = splitStreamBlocks('```\ncode\n```', growth);
    expect(closed.tailInFence).toBe(false);
    expect(closed.tail).toBe('```\ncode\n```');
  });
  it('completed blocks are stable as the reply grows (same strings, so memoised renders are reused)', () => {
    const growth = { text: '', done: [] as string[], tail: '', tailInFence: false };
    const a = splitStreamBlocks('P1.\n\nP2.\n\nP3 grow', growth);
    const b = splitStreamBlocks('P1.\n\nP2.\n\nP3 growing more', growth);
    expect(b.done).toBe(a.done);
    expect(b.tail).toBe('P3 growing more');
  });
  it('joining done + tail with blank lines restores the text (nothing dropped)', () => {
    const t = 'A\n\nB\n- x\n- y\n\n```\nc\n\nd\n```\n\nE tail';
    const s = splitStreamBlocks(t);
    expect([...s.done, s.tail].join('\n\n')).toBe(t);
  });
});

describe('hidePartialLink (IDX-1499)', () => {
  it('a link still being written shows only its words, so the raw address never wraps the line', () => {
    expect(hidePartialLink('with `inline code` and a [link](https://example.com/3')).toBe('with `inline code` and a link');
    expect(hidePartialLink('and a [link](')).toBe('and a link');
    expect(hidePartialLink('see ![chart](https://x/y.pn')).toBe('see ');
  });
  it('a finished link, a bare bracket and a link inside inline code are left as written', () => {
    expect(hidePartialLink('and a [link](https://example.com/3).')).toBe('and a [link](https://example.com/3).');
    expect(hidePartialLink('and a [lin')).toBe('and a [lin');
    expect(hidePartialLink('run `a [x](y')).toBe('run `a [x](y');
  });
});
