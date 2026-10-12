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
