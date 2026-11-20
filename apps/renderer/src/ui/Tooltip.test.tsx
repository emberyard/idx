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
  const tip = screen.getByRole('tooltip');
  expect(tip).toHaveTextContent('Settings⌘,');
  expect(tip.className).toMatch(/\brounded-md\b/);
  expect(tip.className).toMatch(/\btype-caption\b/);
  expect(tip.querySelector('span')).toHaveClass('whitespace-pre-line');
  await user.unhover(btn);
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => btn.focus());
  expect(btn).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id);
  vi.useRealTimers();
});
