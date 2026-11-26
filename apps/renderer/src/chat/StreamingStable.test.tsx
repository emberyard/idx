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
