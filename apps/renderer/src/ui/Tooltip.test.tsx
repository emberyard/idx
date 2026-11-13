import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Button } from './Button';
import { Tooltip } from './Tooltip';

it('shows on focus immediately, on hover after a delay, and describes the trigger', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(<Tooltip label="Settings" keys="mod+,"><Button>gear</Button></Tooltip>);
  const btn = screen.getByRole('button', { name: 'gear' });
  await user.hover(btn);
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => { vi.advanceTimersByTime(600); });
  expect(screen.getByRole('tooltip')).toHaveTextContent('Settings⌘,');
  await user.unhover(btn);
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => btn.focus());
  expect(btn).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id);
  vi.useRealTimers();
});

it('a blank label stays closed, and a later label keeps the same field', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const { rerender } = render(<Tooltip label=""><input aria-label="Address" /></Tooltip>);
  const field = screen.getByRole('textbox', { name: 'Address' });
  await user.hover(field);
  act(() => { vi.advanceTimersByTime(600); });
  act(() => field.focus());
  expect(screen.queryByRole('tooltip')).toBeNull();
  rerender(<Tooltip label="https://example.com"><input aria-label="Address" /></Tooltip>);
  expect(screen.getByRole('textbox', { name: 'Address' })).toBe(field);
  vi.useRealTimers();
});
