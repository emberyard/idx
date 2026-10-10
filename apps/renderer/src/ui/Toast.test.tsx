import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { toast, ToastViewport, useToasts } from './Toast';

it('shows, runs action and auto-dismisses', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const onClick = vi.fn();
  render(<ToastViewport />);
  act(() => { toast({ title: 'Update ready', tone: 'success', action: { label: 'Restart', onClick } }); });
  expect(screen.getByRole('status')).toHaveTextContent('Update ready');
  await userEvent.click(screen.getByRole('button', { name: 'Restart' }));
  expect(onClick).toHaveBeenCalled();
  act(() => { toast({ title: 'Second' }); vi.advanceTimersByTime(6000); });
  expect(useToasts.getState().items).toHaveLength(0);
  vi.useRealTimers();
});
