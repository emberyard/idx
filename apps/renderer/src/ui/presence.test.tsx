import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { exitMs, markMotionSettled, quietEnterMotion, useEnterMotion, usePresence } from './presence';

function Layer({ open }: { open: boolean }) {
  const { mounted, closing } = usePresence(open);
  return mounted ? <div data-testid="layer" data-closing={closing || undefined} /> : null;
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); document.documentElement.style.removeProperty('--idx-motion-exit'); });

it('ticket 61: a closing layer stays mounted, marked data-closing, for the exit token, then unmounts', () => {
  mockMatchMedia(() => false);
  document.documentElement.style.setProperty('--idx-motion-exit', '120ms');
  expect(exitMs()).toBe(120);
  const { rerender } = render(<Layer open />);
  expect(screen.getByTestId('layer')).not.toHaveAttribute('data-closing');
  rerender(<Layer open={false} />);
  expect(screen.getByTestId('layer')).toHaveAttribute('data-closing', 'true');
  act(() => { vi.advanceTimersByTime(120); });
  expect(screen.queryByTestId('layer')).toBeNull();
});

it('reopening mid-exit keeps the same layer, no longer closing', () => {
  mockMatchMedia(() => false);
  document.documentElement.style.setProperty('--idx-motion-exit', '120ms');
  const { rerender } = render(<Layer open />);
  rerender(<Layer open={false} />);
  rerender(<Layer open />);
  act(() => { vi.advanceTimersByTime(200); });
  expect(screen.getByTestId('layer')).not.toHaveAttribute('data-closing');
});

it('prefers-reduced-motion: the exit fade stays (travel and scale are zeroed in CSS), so the layer still never pops out', () => {
  mockMatchMedia((q) => q.includes('reduce'));
  document.documentElement.style.setProperty('--idx-motion-exit', '120ms');
  expect(exitMs()).toBe(120);
  const { rerender } = render(<Layer open />);
  rerender(<Layer open={false} />);
  expect(screen.getByTestId('layer')).toHaveAttribute('data-closing');
  act(() => { vi.advanceTimersByTime(130); });
  expect(screen.queryByTestId('layer')).toBeNull();
});

it('the base token holds a surface that slides out beside a moving column for 180 ms', () => {
  document.documentElement.style.setProperty('--idx-motion-base', '180ms');
  expect(exitMs('base')).toBe(180);
});

function Surface() { return <div data-testid="surface" className={useEnterMotion('animate-panel-in')} />; }

it('enter motion: never before the window settles, and not for a re-mount right after a Settings swap / breakpoint flip', () => {
  const first = render(<Surface />);
  expect(screen.getByTestId('surface')).not.toHaveClass('animate-panel-in'); // launch / restore: just there
  first.unmount();
  markMotionSettled();
  vi.advanceTimersByTime(1000);
  quietEnterMotion();
  const remount = render(<Surface />);
  expect(screen.getByTestId('surface')).not.toHaveClass('animate-panel-in');
  remount.unmount();
  vi.advanceTimersByTime(1000);
  render(<Surface />);
  expect(screen.getByTestId('surface')).toHaveClass('animate-panel-in'); // a real opening
});
