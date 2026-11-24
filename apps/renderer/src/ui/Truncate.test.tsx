import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../test/resizeObserver';
import { splitPath, Truncate, TruncatePath } from './Truncate';
import { tipOf } from '../test/tooltip';

// jsdom has no layout: fake the two widths the overflow check reads.
const fakeWidths = (el: Element, scroll: number, client: number) => {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => scroll });
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => client });
};

describe('Truncate', () => {
  let ro: ReturnType<typeof installResizeObserver>;
  afterEach(() => ro.restore());

  it('sets the full text as the kit tooltip only while the text is actually cut off', () => {
    ro = installResizeObserver();
    render(<Truncate text="a-rather-long-project-name" />);
    const el = screen.getByText('a-rather-long-project-name');
    // Clamped, never a nowrap pixel cut: that one can end "column …" (a space before the dots).
    expect(el).toHaveClass('line-clamp-1', 'whitespace-normal');
    expect(el).not.toHaveClass('truncate', 'whitespace-nowrap');
    expect(el).not.toHaveAttribute('title');
    expect(tipOf(el)).toBeNull(); // fits (jsdom widths are 0)
    fakeWidths(el, 240, 120);
    ro.resizeAll(120);
    expect(tipOf(el)).toBe('a-rather-long-project-name');
    expect(el).not.toHaveAttribute('title');
    fakeWidths(el, 120, 120);
    ro.resizeAll(120);
    expect(tipOf(el)).toBeNull();
  });

  it('a path keeps its file name: folders ellipsize first, full path on hover when cut', () => {
    ro = installResizeObserver();
    const { container } = render(<TruncatePath path="src/some/deep/folder/long-file-name.ts" />);
    const [dir, base] = container.querySelectorAll('[data-path] > span');
    expect(dir).toHaveTextContent('src/some/deep/folder/');
    expect(dir).toHaveClass('truncate', 'shrink');
    expect(base).toHaveTextContent('long-file-name.ts');
    expect(base).toHaveClass('shrink-0');
    expect(tipOf(container.querySelector('[data-path]')!)).toBeNull();
    fakeWidths(dir!, 160, 40);
    ro.resizeAll(40);
    expect(tipOf(container.querySelector('[data-path]')!)).toBe('src/some/deep/folder/long-file-name.ts');
    expect(container.querySelector('[data-path]')).not.toHaveAttribute('title');
  });

  it('measures only when its text changes or its box resizes, never on an unrelated parent re-render', () => {
    ro = installResizeObserver();
    const reads = vi.fn(() => 100);
    const proto = HTMLElement.prototype;
    const prev = Object.getOwnPropertyDescriptor(proto, 'scrollWidth');
    Object.defineProperty(proto, 'scrollWidth', { configurable: true, get: reads });
    try {
      const Parent = ({ tick, text }: { tick: number; text: string }) => <div data-tick={tick}><Truncate text={text} /></div>;
      const { rerender } = render(<Parent tick={0} text="title" />);
      const base = reads.mock.calls.length;
      for (let i = 1; i <= 50; i++) rerender(<Parent tick={i} text="title" />); // e.g. a message per render
      expect(reads.mock.calls.length).toBe(base);
      rerender(<Parent tick={51} text="renamed" />);
      expect(reads.mock.calls.length).toBe(base + 1);
      ro.resizeAll(80);
      expect(reads.mock.calls.length).toBe(base + 2);
    } finally {
      if (prev) Object.defineProperty(proto, 'scrollWidth', prev); else delete (proto as { scrollWidth?: number }).scrollWidth;
    }
  });

  it('a text that fits is shown as written, its own dots included (the copy uses the ellipsis character; the box adds dots only when it cuts)', () => {
    render(<Truncate text="Reading..." />);
    expect(screen.getByText('Reading...')).toBeInTheDocument();
  });

  // ticket 1191 (review of PR 1378): words the line does not show stay its accessible description, as the old title made them.
  it('full text that differs from the shown text is the aria-description; a plain cut line gets none', () => {
    ro = installResizeObserver();
    const { rerender } = render(<Truncate text="Fix the login" full="Fix the login bug on the settings page" data-testid="t" />);
    const el = screen.getByTestId('t');
    expect(el).toHaveAttribute('aria-description', 'Fix the login bug on the settings page');
    expect(tipOf(el)).toBe('Fix the login bug on the settings page');
    rerender(<Truncate text="Fix the login" full="Fix the login" data-testid="t" />);
    expect(el).not.toHaveAttribute('aria-description');
    rerender(<Truncate text="Fix the login" data-testid="t" />);
    expect(el).not.toHaveAttribute('aria-description');
  });

  it('splitPath', () => {
    expect(splitPath('a/b/c.ts')).toEqual({ dir: 'a/b/', base: 'c.ts' });
    expect(splitPath('README.md')).toEqual({ dir: '', base: 'README.md' });
    expect(splitPath('a/b/')).toEqual({ dir: 'a/', base: 'b/' });
  });
});
