import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Button } from './Button';
import { DropdownMenu, type MenuEntry } from './DropdownMenu';

it('opens a keyboard-navigable menu and selects an item', async () => {
  const user = userEvent.setup();
  const pin = vi.fn();
  const archive = vi.fn();
  const entries: MenuEntry[] = [
    { kind: 'label', id: 'l', label: 'Session' },
    { kind: 'item', id: 'pin', label: 'Pin', onSelect: pin },
    { kind: 'separator', id: 's' },
    { kind: 'item', id: 'archive', label: 'Archive', destructive: true, onSelect: archive },
  ];
  render(<DropdownMenu label="Session actions" entries={entries} trigger={(p) => <Button {...p}>More</Button>} />);
  const trigger = screen.getByRole('button', { name: 'More' });
  expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
  await user.click(trigger);
  expect(screen.getByRole('menu', { name: 'Session actions' })).toBeInTheDocument();
  await user.keyboard('{ArrowDown}{Enter}');
  expect(archive).toHaveBeenCalled();
  expect(screen.queryByRole('menu')).toBeNull();
  await user.click(trigger);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(trigger).toHaveFocus();
});
