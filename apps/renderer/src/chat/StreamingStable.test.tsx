import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { preloadMarkdown } = await import('./LazyMarkdown');
await preloadMarkdown();
const { StreamingMarkdown } = await import('./StreamingMarkdown');

it('Polish A: a block that finishes keeps its element (no remount, no jump)', () => {
  const { container, rerender } = render(<StreamingMarkdown text={'First paragraph grows'} />);
  const before = container.querySelector('.prose-idx')!.firstElementChild;
  rerender(<StreamingMarkdown text={'First paragraph grows\n\nSecond'} />);
  expect(container.querySelector('.prose-idx')!.firstElementChild).toBe(before);
});

it('Polish A: an unfinished code fence streams inside the code block frame (header + body), unhighlighted', () => {
  render(<StreamingMarkdown text={'```ts\nconst a = 1;\nconst b'} />);
  const shell = screen.getByTestId('code-block-streaming');
  expect(shell.querySelector('[data-code-header]')).toHaveTextContent('ts');
  expect(shell.querySelector('pre')).toHaveTextContent('const a = 1; const b');
});

it('IDX-1499: a link still streaming shows its words, never its raw address (the line does not wrap and fold back)', () => {
  const { container, rerender } = render(<StreamingMarkdown text={'Paragraph 4 explains it, with `inline code` and a [link](https://example.com/3'} />);
  expect(container.querySelector('.prose-idx')).not.toHaveTextContent('https://example.com');
  expect(container.querySelector('.prose-idx')).toHaveTextContent('and a link');
  rerender(<StreamingMarkdown text={'Paragraph 4 explains it, with `inline code` and a [link](https://example.com/3).'} />);
  expect(container.querySelector('.prose-idx a')).toHaveTextContent('link');
});

it('ticket 1871: the caret sits after the last character written, not at the far edge', () => {
  const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
  const rects = Range.prototype.getClientRects;
  const bounds = Element.prototype.getBoundingClientRect;
  Range.prototype.getClientRects = () => [box(140, 30, 8, 20)] as unknown as DOMRectList;
  Element.prototype.getBoundingClientRect = () => box(100, 10, 600, 40);
  try {
    const { container } = render(<StreamingMarkdown text={'Half a sentence'} />);
    const caret = container.querySelector<HTMLElement>('[data-stream-caret]')!;
    expect([caret.style.left, caret.style.top, caret.style.height]).toEqual(['48px', '20px', '20px']);
    expect(caret.style.margin).toBe('0px'); // the prose gap between blocks would push it below the line
  } finally {
    Range.prototype.getClientRects = rects;
    Element.prototype.getBoundingClientRect = bounds;
  }
});
