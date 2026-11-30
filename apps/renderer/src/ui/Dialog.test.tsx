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

it('centres the dialog above its scrim (IDX-1217 D19)', () => {
  render(<Dialog open onOpenChange={() => {}} title="Rename"><Button>Save</Button></Dialog>);
  const dialog = screen.getByRole('dialog', { name: 'Rename' });
  const scrim = document.querySelector('[data-dialog-scrim]');
  expect(scrim).not.toBeNull();
  expect(dialog.compareDocumentPosition(scrim!)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  expect(dialog.className).toContain('layer-sticky'); // ticket 1339: the z-order scale
  expect(dialog.parentElement?.className).toContain('place-items-center');
  expect(dialog.parentElement?.className).not.toContain('dialog-backdrop');
});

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

it('danger severity: no rail or shield, the same rounded corners, Cancel focused first, backdrop click still cancels (IDX-1183 r3)', async () => {
  const user = userEvent.setup();
  const closed: boolean[] = [];
  render(
    <Dialog open onOpenChange={(o) => closed.push(o)} severity="danger" title="Delete project?" description="Its chats are lost.">
      <Button variant="destructive">Delete</Button>
      <Button data-dialog-cancel>Cancel</Button>
    </Dialog>,
  );
  const dialog = screen.getByRole('dialog', { name: /Delete project\?/ });
  expect(dialog).toHaveAttribute('data-severity', 'danger');
  expect(dialog).toHaveClass('rounded-dialog');
  expect(dialog.querySelector('[data-dialog-bar]')).toBeNull();
  expect(dialog.querySelector('[data-dialog-icon]')).toBeNull();
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  await user.click(dialog.parentElement!);
  expect(closed).toEqual([false]);
});

it('Escape closes only the top dialog when two are open', async () => {
  const user = userEvent.setup();
  const top: boolean[] = [];
  const bottom: boolean[] = [];
  render(
    <>
      <Dialog open onOpenChange={(o) => bottom.push(o)} title="Bottom"><Button>Stay</Button></Dialog>
      <Dialog open onOpenChange={(o) => top.push(o)} title="Top"><Button>Go</Button></Dialog>
    </>,
  );
  expect(screen.getAllByRole('dialog')).toHaveLength(2);
  await user.keyboard('{Escape}');
  expect(top).toEqual([false]);
  expect(bottom).toEqual([]);
  expect(screen.getByRole('dialog', { name: 'Bottom' })).toBeInTheDocument();
});

it.each(['normal', 'important'] as const)('%s severity keeps the usual look', (severity) => {
  render(<Dialog open onOpenChange={() => {}} severity={severity} title="Rename"><Button>OK</Button></Dialog>);
  const dialog = screen.getByRole('dialog', { name: 'Rename' });
  expect(dialog).toHaveClass('rounded-dialog');
  expect(dialog.querySelector('[data-dialog-bar]')).toBeNull();
  expect(dialog.querySelector('[data-dialog-icon]')).toBeNull();
});

it('an inFront dialog stays the front one when a later dialog opens (ticket 1356)', async () => {
  const user = userEvent.setup();
  const front: boolean[] = [];
  const later: boolean[] = [];
  render(
    <>
      <Dialog open inFront onOpenChange={(o) => front.push(o)} title="Phone"><Button>Pick</Button></Dialog>
      <Dialog open onOpenChange={(o) => later.push(o)} title="Later"><Button>Other</Button></Dialog>
    </>,
  );
  const phone = screen.getByRole('dialog', { name: 'Phone' });
  const other = screen.getByRole('dialog', { name: 'Later', hidden: true });
  expect(other.parentElement).toHaveAttribute('inert');
  expect(phone.parentElement).not.toHaveAttribute('inert');
  expect(phone.parentElement!.className).toContain('layer-menu');
  await user.keyboard('{Escape}');
  expect(front).toEqual([false]);
  expect(later).toEqual([]);
});

it('a danger dialog opened over another keeps Cancel focused: the dialog behind does not hand focus back to its opener (the rollback confirm over Settings)', async () => {
  function Confirm() {
    const [n, setN] = useState(0);
    // a late answer (the list of what is lost) re-renders the dialog; its onOpenChange is a new function each time
    if (n === 0) queueMicrotask(() => setN(1));
    return (
      <Dialog open onOpenChange={(o) => { if (!o) setN(-1); }} severity="danger" title="Install the previous version?">
        <p>{n === 1 ? 'Lost: 1 chat' : '…'}</p>
        <Button data-dialog-cancel>Cancel</Button>
        <Button>Install</Button>
      </Dialog>
    );
  }
  render(
    <>
      <textarea aria-label="Message" />
      <Dialog open onOpenChange={() => {}} title="Settings"><Button>Close</Button></Dialog>
      <Confirm />
    </>,
  );
  await screen.findByText('Lost: 1 chat');
  await new Promise((r) => setTimeout(r, 20));
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
});
