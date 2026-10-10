import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { installResizeObserver } from '../test/resizeObserver';
import { splitPath, Truncate, TruncatePath } from './Truncate';

// jsdom has no layout: fake the two widths the overflow check reads.
const fakeWidths = (el: Element, scroll: number, client: number) => {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => scroll });
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => client });
};

describe('Truncate', () => {
  let ro: ReturnType<typeof installResizeObserver>;
  afterEach(() => ro.restore());

  it('sets the full text as title only while the text is actually cut off', () => {
    ro = installResizeObserver();
    render(<Truncate text="a-rather-long-project-name" />);
    const el = screen.getByText('a-rather-long-project-name');
    expect(el).toHaveClass('truncate');
    expect(el).not.toHaveAttribute('title'); // fits (jsdom widths are 0)
    fakeWidths(el, 240, 120);
    ro.resizeAll(120);
    expect(el).toHaveAttribute('title', 'a-rather-long-project-name');
    fakeWidths(el, 120, 120);
    ro.resizeAll(120);
    expect(el).not.toHaveAttribute('title');
  });

  it('a path keeps its file name: folders ellipsize first, full path on hover when cut', () => {
    ro = installResizeObserver();
    const { container } = render(<TruncatePath path="src/some/deep/folder/long-file-name.ts" />);
    const [dir, base] = container.querySelectorAll('[data-path] > span');
    expect(dir).toHaveTextContent('src/some/deep/folder/');
    expect(dir).toHaveClass('truncate', 'shrink');
    expect(base).toHaveTextContent('long-file-name.ts');
    expect(base).toHaveClass('shrink-0');
    expect(container.querySelector('[data-path]')).not.toHaveAttribute('title');
    fakeWidths(dir!, 160, 40);
    ro.resizeAll(40);
    expect(container.querySelector('[data-path]')).toHaveAttribute('title', 'src/some/deep/folder/long-file-name.ts');
  });

  it('splitPath', () => {
    expect(splitPath('a/b/c.ts')).toEqual({ dir: 'a/b/', base: 'c.ts' });
    expect(splitPath('README.md')).toEqual({ dir: '', base: 'README.md' });
    expect(splitPath('a/b/')).toEqual({ dir: 'a/', base: 'b/' });
  });
});
