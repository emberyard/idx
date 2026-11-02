import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { blocksOf, RichText } from './parts/rich';

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (id: string, code: string) => {
      if (String(code).includes('nope')) throw new Error('bad');
      return { svg: `<svg id="${id}" viewBox="0 0 80 30"><text>ok</text></svg>` };
    }),
  },
}));

it('splits tables, lists, quotes and fenced code without keeping HTML', () => {
  const blocks = blocksOf('<b>no</b>\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n- parent\n  - child\n- [x] done\n\n> note\n\n```ts\nconst a = 1\n```');
  expect(blocks.map((b) => b.kind)).toEqual(['p', 'table', 'list', 'quote', 'code']);
  render(<RichText text={'<b>no</b>\n\n| A | B |\n| --- | --- |\n| `1` | 2 |\n\n- parent\n  - child\n- [ ] open\n\n> note\n\n```ts\nconst a = 1\n```'} />);
  expect(document.querySelector('b')).toBeNull();
  expect(screen.getByRole('region', { name: 'Table' }).querySelector('td code')).toHaveTextContent('1');
  expect(document.querySelector('ul ul')).toHaveTextContent('child');
  expect(document.querySelector('blockquote')).toHaveTextContent('note');
  const block = screen.getByTestId('code-block');
  expect(block).toHaveTextContent('ts');
  expect(block.querySelector('pre')?.textContent).toBe('const a = 1');
  expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument();
});

it('draws a diagram in a sandboxed frame and falls back to code', async () => {
  cleanup();
  const { rerender } = render(<RichText text={'```mermaid\nflowchart LR\n  A-->B\n```'} />);
  const frame = await screen.findByTitle('Diagram');
  expect(frame).toHaveAttribute('sandbox', '');
  rerender(<RichText text={'```mermaid\nnope\n```'} />);
  await waitFor(() => expect(screen.getByTestId('code-block')).toHaveTextContent('nope'));
  expect(screen.queryByTitle('Diagram')).toBeNull();
});
