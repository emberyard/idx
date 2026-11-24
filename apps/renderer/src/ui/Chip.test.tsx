import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Chip } from './Chip';

it('a filter chip toggles with Enter and Space and says so with aria-pressed', async () => {
  const user = userEvent.setup();
  const onClick = vi.fn();
  const { rerender } = render(<Chip label="Needs you" onClick={onClick} />);
  const chip = screen.getByRole('button', { name: 'Needs you' });
  expect(chip).toHaveAttribute('aria-pressed', 'false');
  expect(chip.className).toMatch(/\bfocus-ring\b/);
  await user.tab();
  expect(chip).toHaveFocus();
  await user.keyboard('{Enter}');
  await user.keyboard(' ');
  expect(onClick).toHaveBeenCalledTimes(2);
  rerender(<Chip label="Needs you" selected onClick={onClick} />);
  expect(screen.getByRole('button', { name: 'Needs you' })).toHaveAttribute('aria-pressed', 'true');
});
it('a value chip is a picker trigger', () => {
  render(<Chip variant="value" label="Claude" haspopup="menu" expanded />);
  const chip = screen.getByRole('button', { name: 'Claude' });
  expect(chip).toHaveAttribute('aria-haspopup', 'menu');
  expect(chip).toHaveAttribute('aria-expanded', 'true');
  expect(chip).not.toHaveAttribute('aria-pressed');
});
it('a removable chip carries an x button named Remove <name>', async () => {
  const user = userEvent.setup();
  const onRemove = vi.fn();
  render(<Chip variant="removable" label="src/app" onRemove={onRemove} />);
  const remove = screen.getByRole('button', { name: 'Remove src/app' });
  expect(remove.className).toMatch(/\bsize-6\b/);
  expect(remove.className).toMatch(/\bfocus-ring-inset\b/);
  await user.click(remove);
  expect(onRemove).toHaveBeenCalled();
});
it('status and risk chips are read-only words in their tone, sm is 20 and md is 28', () => {
  const { container, rerender } = render(<Chip variant="risk" tone="danger" label="High risk" size="sm" />);
  const el = container.querySelector('[data-kit="chip"]')!;
  expect(el.tagName).toBe('SPAN');
  expect(el.className).toMatch(/bg-danger-surface/);
  expect(el.className).toMatch(/\bmin-h-chip\b/);
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<Chip variant="status" tone="attn" label="Needs you" />);
  expect(container.querySelector('[data-kit="chip"]')!.className).toMatch(/\bmin-h-control-sm\b/);
});
it('disabled is out of reach and at the disabled opacity', () => {
  render(<Chip label="Later" disabled />);
  const chip = screen.getByRole('button', { name: 'Later' });
  expect(chip).toBeDisabled();
  expect(chip.className).toMatch(/disabled:opacity-\(--idx-effect-disabled-opacity\)/);
});
