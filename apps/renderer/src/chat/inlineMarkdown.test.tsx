import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InlineMarkdown, stripInlineMarkdown } from './inlineMarkdown';

describe('inline markdown (ticket 744)', () => {
  it('renders bold, italic and code, and keeps a link as its label', () => {
    const { container } = render(<InlineMarkdown text={'Shipped **labels** and *tabs* in `src/a.ts`. See [the PR](https://example.com/pr).'} />);
    expect(container.querySelector('strong')).toHaveTextContent('labels');
    expect(container.querySelector('em')).toHaveTextContent('tabs');
    expect(container.querySelector('code')).toHaveTextContent('src/a.ts');
    expect(container.querySelector('a')).toBeNull();
    expect(screen.getByText(/See/)).toHaveTextContent('See the PR.');
    expect(container.innerHTML).not.toContain('<script');
    expect(container.textContent).not.toContain('**');
  });

  it('strips markers for a tooltip or an accessible name', () => {
    expect(stripInlineMarkdown('**bold** and *italic* `code` [go](https://x.test)')).toBe('bold and italic code go');
    expect(stripInlineMarkdown('file_name stays')).toBe('file_name stays');
  });
});
