import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HISTORY } from '#config';
import { LazyFallback } from './LazyFallback';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('stays invisible for the skeleton delay, then shows the kit skeleton', () => {
  const { container } = render(<LazyFallback />);
  const wrap = container.querySelector('[data-lazy-fallback]')!;
  expect(wrap).toHaveClass('invisible');
  expect(wrap).toHaveAttribute('data-skeleton-delay', 'pending');
  expect(wrap.querySelector('[data-kit="skeleton"]')).not.toBeNull();
  act(() => { vi.advanceTimersByTime(HISTORY.skeletonDelayMs - 1); });
  expect(wrap).toHaveClass('invisible');
  act(() => { vi.advanceTimersByTime(1); });
  expect(wrap).not.toHaveClass('invisible');
  expect(wrap).not.toHaveAttribute('data-skeleton-delay');
});
