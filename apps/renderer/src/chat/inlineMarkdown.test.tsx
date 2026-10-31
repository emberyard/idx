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

  it('drops an unmatched marker left by a cut quote, and keeps multiplication', () => {
    const cut = '**It is a good sign, but rea…';
    const { container } = render(<InlineMarkdown text={cut} />);
    expect(container.textContent).toBe('It is a good sign, but rea…');
    expect(container.textContent).not.toContain('*');
    expect(stripInlineMarkdown(cut)).toBe('It is a good sign, but rea…');
    const math = '2 * 3';
    const shown = render(<InlineMarkdown text={math} />);
    expect(shown.container.textContent).toBe('2 * 3');
    expect(stripInlineMarkdown(math)).toBe('2 * 3');
    expect(stripInlineMarkdown('use `code')).toBe('use code');
  });
});
