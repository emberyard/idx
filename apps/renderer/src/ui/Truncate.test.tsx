import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installResizeObserver } from '../test/resizeObserver';
import { resetTooltipWarmth } from './Tooltip';
import { splitPath, Truncate, TruncatePath } from './Truncate';

async function hoverTip(el: HTMLElement): Promise<HTMLElement | null> {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await user.hover(el);
  act(() => { vi.advanceTimersByTime(600); });
  return screen.queryByRole('tooltip');
}

async function leaveTip(el: HTMLElement): Promise<void> {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  await user.unhover(el);
  act(() => { vi.advanceTimersByTime(600); });
}

// jsdom has no layout: fake the two widths the overflow check reads.
const fakeWidths = (el: Element, scroll: number, client: number) => {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => scroll });
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => client });
};

describe('Truncate', () => {
  let ro: ReturnType<typeof installResizeObserver>;
  afterEach(() => { ro.restore(); resetTooltipWarmth(); vi.useRealTimers(); });

  it('shows the full text in a tooltip only while the text is actually cut off', async () => {
    ro = installResizeObserver();
    render(<Truncate text="a-rather-long-project-name" />);
    const el = screen.getByText('a-rather-long-project-name');
    expect(el).toHaveClass('truncate');
    expect(el).not.toHaveAttribute('title');
    expect(await hoverTip(el)).toBeNull(); // fits (jsdom widths are 0)
    fakeWidths(el, 240, 120);
    ro.resizeAll(120);
    expect(el).not.toHaveAttribute('title');
    expect(await hoverTip(el)).toHaveTextContent('a-rather-long-project-name');
    await leaveTip(el);
    fakeWidths(el, 120, 120);
    ro.resizeAll(120);
    expect(el).not.toHaveAttribute('title');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('a longer full string is the tooltip even before the line is cut', async () => {
    ro = installResizeObserver();
    render(<Truncate text="Release…" full="Release notes for November" />);
    const el = screen.getByText('Release…');
    expect(el).not.toHaveAttribute('title');
    expect(await hoverTip(el)).toHaveTextContent('Release notes for November');
  });

  it('a path keeps its file name: folders ellipsize first, full path on hover when cut', async () => {
    ro = installResizeObserver();
    const { container } = render(<TruncatePath path="src/some/deep/folder/long-file-name.ts" />);
    const [dir, base] = container.querySelectorAll('[data-path] > span');
    expect(dir).toHaveTextContent('src/some/deep/folder/');
    expect(dir).toHaveClass('truncate', 'shrink');
    expect(base).toHaveTextContent('long-file-name.ts');
    expect(base).toHaveClass('shrink-0');
    const path = container.querySelector('[data-path]') as HTMLElement;
    expect(path).not.toHaveAttribute('title');
    fakeWidths(dir!, 160, 40);
    ro.resizeAll(40);
    expect(path).not.toHaveAttribute('title');
    expect(await hoverTip(path)).toHaveTextContent('src/some/deep/folder/long-file-name.ts');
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

  it('splitPath', () => {
    expect(splitPath('a/b/c.ts')).toEqual({ dir: 'a/b/', base: 'c.ts' });
    expect(splitPath('README.md')).toEqual({ dir: '', base: 'README.md' });
    expect(splitPath('a/b/')).toEqual({ dir: 'a/', base: 'b/' });
  });
});
