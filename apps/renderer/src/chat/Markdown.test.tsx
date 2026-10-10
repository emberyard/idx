import { getPreloadMock as pm } from '../test/preloadMock';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code><span class="line">${code}</span></code></pre>`),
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

it('opens links externally', async () => {
  render(<Markdown text="[docs](https://example.com)" />);
  await userEvent.click(screen.getByRole('link', { name: 'docs' }));
  expect(pm().openExternal).toHaveBeenCalledWith('https://example.com');
});
