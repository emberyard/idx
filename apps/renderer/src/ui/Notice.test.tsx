import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Notice, NOTICE_VARIANTS } from './Notice';

it('announces an error as an alert and everything else as a polite status', () => {
  for (const v of NOTICE_VARIANTS) {
    const { unmount } = render(<Notice variant={v}>Words</Notice>);
    expect(screen.getByRole(v === 'error' ? 'alert' : 'status')).toHaveAttribute('data-variant', v);
    unmount();
  }
});
it('paints an error in danger tokens and keeps info and warning in ink (no blue, no second amber)', () => {
  const { rerender } = render(<Notice variant="error">x</Notice>);
  expect(screen.getByRole('alert').className).toMatch(/bg-danger-surface.*text-danger-text|text-danger-text.*bg-danger-surface/);
  rerender(<Notice variant="warning">x</Notice>);
  const cls = screen.getByRole('status').className;
  expect(cls).toMatch(/\btext-foreground\b/);
  expect(cls).not.toMatch(/attn|blue|amber/);
});
it('has one action slot and a dismiss button that is named and works from the keyboard', async () => {
  const user = userEvent.setup();
  const onDismiss = vi.fn();
  render(<Notice action={<button type="button">Fix it</button>} onDismiss={onDismiss} dismissLabel="Dismiss">Limit reached</Notice>);
  expect(screen.getByRole('button', { name: 'Fix it' })).toBeInTheDocument();
  await user.tab();
  await user.tab();
  expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(onDismiss).toHaveBeenCalled();
});
it('has a bar layout for under a header', () => {
  render(<Notice layout="bar">x</Notice>);
  expect(screen.getByRole('status')).toHaveAttribute('data-layout', 'bar');
  expect(screen.getByRole('status').className).toMatch(/\bw-full\b/);
});
