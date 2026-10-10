import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { useOverlayStore } from './overlay';

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open</Button>
      <Dialog open={open} onOpenChange={setOpen} title="Rename session">
        <Button>First</Button>
        <Button>Second</Button>
      </Dialog>
    </>
  );
}

it('is a labelled modal that traps focus, closes on Escape and restores focus', async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const opener = screen.getByRole('button', { name: 'Open' });
  await user.click(opener);
  const dialog = screen.getByRole('dialog', { name: 'Rename session' });
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(useOverlayStore.getState().count).toBe(1);
  expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
  await user.tab();
  await user.tab();
  expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(opener).toHaveFocus();
  expect(useOverlayStore.getState().count).toBe(0);
});
