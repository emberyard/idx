import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPreloadMock as pm } from '../test/preloadMock';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code><span class="line">${code}</span></code></pre>`),
}));
vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (id: string, code: string) => {
      if (String(code).includes('nope')) throw new Error('bad');
      return { svg: `<svg id="${id}" viewBox="0 0 120 40"><text>ok</text></svg>` };
    }),
  },
}));
const { Markdown } = await import('./Markdown');

it('renders prose, inline code and highlighted blocks', async () => {
  render(<Markdown text={'## Plan\n\n- add `farewell()`\n\n```js\nconst a = 1\n```'} />);
  expect(screen.getByRole('heading', { level: 2, name: 'Plan' })).toBeInTheDocument();
  expect(screen.getByText('farewell()').tagName).toBe('CODE');
  const block = screen.getByTestId('code-block');
  expect(block).toHaveTextContent('js');
  await waitFor(() => expect(block.querySelector('.shiki')).not.toBeNull());
});

it('draws a mermaid fence in a sandboxed frame and keeps a bad diagram as code', async () => {
  const { rerender } = render(<Markdown text={'```mermaid\nflowchart LR\n  A-->B\n```'} />);
  const frame = await screen.findByTitle('Diagram');
  expect(frame.tagName).toBe('IFRAME');
  expect(frame).toHaveAttribute('sandbox', '');
  expect(frame.getAttribute('srcdoc') ?? '').toContain('<svg');
  rerender(<Markdown text={'```mermaid\nnope\n```'} />);
  await waitFor(() => expect(screen.getByTestId('code-block')).toHaveTextContent('mermaid'));
  expect(screen.queryByTitle('Diagram')).toBeNull();
});

it('tables, task lists, quotes and inline code keep their structure', () => {
  render(<Markdown text={['| Name | Note |', '| --- | --- |', '| `one` | two |', '', '- parent', '  - child', '- [x] done', '- [ ] open', '', '> quoted'].join('\n')} />);
  const table = document.querySelector('[data-table]');
  expect(table).not.toBeNull();
  expect(table?.getAttribute('aria-label')).toBe('Table');
  expect(table?.querySelector('td code')?.textContent).toBe('one');
  // IDX-801: the table scrolls inside its own box. It must not be a max-content block that widens the answer.
  expect(table?.className).toMatch(/overflow-x-auto/);
  expect(table?.className).toMatch(/max-w-full/);
  // The transcript scrolls on y only, so this box is the sideways scroller, not a second one on the column.
  const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
  expect(css).toMatch(/\[data-transcript-scroller\] \{ overflow-x: clip; \}/);
  expect(document.querySelector('blockquote')).toHaveTextContent('quoted');
  expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
  expect(document.querySelector('ul ul')).not.toBeNull();
});

it('a plain sentence skips the markdown parser and a list does not', () => {
  const { rerender } = render(<Markdown text="The composer stays put while this sentence grows." />);
  const p = document.querySelector('.prose-idx p');
  expect(p?.textContent).toBe('The composer stays put while this sentence grows.');
  expect(document.querySelector('ul')).toBeNull();
  rerender(<Markdown text={'- one\n- two'} />);
  expect(document.querySelectorAll('li')).toHaveLength(2);
});

it('opens links externally', async () => {
  render(<Markdown text="[docs](https://example.com)" />);
  await userEvent.click(screen.getByRole('link', { name: 'docs' }));
  expect(pm().openExternal).toHaveBeenCalledWith('https://example.com');
});

it('a table is at least the column (ticket 2018), as wide as its content needs, and scrolls when wider', () => {
  const css = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
  // ticket 1259: max-content (capped by the breakout room) so a table uses the room before it wraps its cells.
  expect(css).toMatch(/& > \[data-table\], & > \[data-table-block\] \{ width: max-content; min-width: 100%; max-width: 100%; \}/);
  expect(css).toMatch(/& table \{[^}]*width: auto; min-width: 0;/);
  expect(css).not.toMatch(/& table \{[^}]*min-width: 100%/);
  expect(css).toMatch(/& th, & td \{[^}]*overflow-wrap: anywhere;/);
  expect(css).toMatch(/& th, & td \{[^}]*white-space: normal;/);
  expect(css).not.toMatch(/td:first-child \{[^}]*white-space:\s*nowrap/);
  expect(css).not.toMatch(/& th \{[^}]*white-space:\s*nowrap/);
});

describe('ticket 1352: a message parsed once is not parsed again', () => {
  it('the same text gives the same kept tree; another text or another link mode is parsed on its own', async () => {
    const { parseMarkdown } = await import('./Markdown');
    const a = parseMarkdown('**bold** and /tmp/x.ts', true);
    expect(parseMarkdown('**bold** and /tmp/x.ts', true)).toBe(a);
    expect(parseMarkdown('**bold** and /tmp/x.ts', false)).not.toBe(a);
    expect(parseMarkdown('**bold** and /tmp/y.ts', true)).not.toBe(a);
    expect(a.known).toEqual(['/tmp/x.ts']);
  });
});
