import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HISTORY } from '#config';
import { AsyncBoundary } from './AsyncBoundary';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('Polish A: a skeleton holds its space at once but shows only after the delay (fast loads never flash it)', () => {
  const { rerender } = render(<AsyncBoundary status="loading" isEmpty skeleton={<p>skel</p>} empty={null}>data</AsyncBoundary>);
  const wrap = screen.getByText('skel').parentElement!;
  expect(wrap).toHaveClass('invisible');
  act(() => { vi.advanceTimersByTime(HISTORY.skeletonDelayMs); });
  expect(wrap).not.toHaveClass('invisible');
  rerender(<AsyncBoundary status="ready" isEmpty={false} skeleton={<p>skel</p>} empty={null}>data</AsyncBoundary>);
  expect(screen.getByText('data')).toBeInTheDocument();
});
