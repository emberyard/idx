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

// ticket 218: a bottom tip floats above the chat's composer (it sat on Send/Attach in short windows); no composer = the corner.
it('a bottom tip sits just above the composer slot, right-aligned with it; without a composer it stays in the corner', () => {
  const slot = document.createElement('div');
  slot.dataset.testid = 'composer-slot';
  slot.getBoundingClientRect = () => ({ top: window.innerHeight - 120, bottom: window.innerHeight, left: 100, right: window.innerWidth - 40, width: 0, height: 120, x: 0, y: 0, toJSON: () => ({}) });
  document.body.appendChild(slot);
  render(<ToastViewport />);
  act(() => { toast({ title: 'Tip: Toggle sidebar with ⌘B', placement: 'bottom' }); });
  const region = document.querySelector<HTMLElement>('[data-toast-region="bottom"]')!;
  expect(region.style.bottom).toContain('120px');
  expect(region.style.right).toBe('40px');
  slot.remove();
  act(() => { useToasts.setState({ items: [] }); });
  act(() => { toast({ title: 'Another tip', placement: 'bottom' }); });
  expect(document.querySelector<HTMLElement>('[data-toast-region="bottom"]')!.style.bottom).toBe('');
});
