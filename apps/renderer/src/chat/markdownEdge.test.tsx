import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fixImagePaths, Markdown } from './Markdown';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

// ticket 926 (component audit c020, c034).
describe('markdown edge cases', () => {
  it('every paragraph, item and cell picks its own direction (RTL inside an English reply)', () => {
    const { container } = render(<Markdown text={'שלום עולם\n\n- مرحبا\n\n| a |\n| - |\n| ב |'} />);
    for (const sel of ['p', 'li', 'td', 'th']) expect(container.querySelector(sel)?.getAttribute('dir'), sel).toBe('auto');
  });
  it('an image path with spaces renders as an image, not raw text; fences and titles are left alone', () => {
    expect(fixImagePaths('see ![shot](my shots/a b.png) here')).toBe('see ![shot](<my shots/a b.png>) here');
    expect(fixImagePaths('![t](a.png "a title")')).toBe('![t](a.png "a title")');
    const fenced = '\x60\x60\x60md\n![x](a b.png)\n\x60\x60\x60\n';
    expect(fixImagePaths(fenced)).toBe(fenced);
    const { container } = render(<Markdown text={'![shot](my shots/a b.png)'} />);
    expect(container.textContent).not.toContain('![');
  });
});
