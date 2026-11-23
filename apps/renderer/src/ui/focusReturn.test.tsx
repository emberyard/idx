// ticket 1353: keyboard and focus. A layer that closes gives focus back to what opened it (the message box when that is gone), never the page body;
// a menu takes focus once it is placed, so its keys work. The real computed behaviour is asserted in scripts/live/focus-check.mjs (pnpm live:focus).
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { expect, it } from 'vitest';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { DropdownMenu } from './DropdownMenu';
import { focusIsLost, returnFocus } from './focus';
import { Popover } from './Popover';

const frame = () => act(() => new Promise<void>((r) => requestAnimationFrame(() => r())));

it('returnFocus: the opener when it is on the page, else the message box, never the body', () => {
  render(<><button type="button">Opener</button><textarea aria-label="Message" /></>);
  const opener = screen.getByRole('button', { name: 'Opener' });
  returnFocus(opener);
  expect(opener).toHaveFocus();
  const gone = document.createElement('button');
  returnFocus(gone);
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus();
  expect(focusIsLost()).toBe(false);
});

it('a menu opened with the keyboard takes focus, so arrows move its rows', async () => {
  const user = userEvent.setup();
  render(<DropdownMenu label="Chat" entries={[{ kind: 'item', id: 'a', label: 'Rename', onSelect: () => {} }, { kind: 'item', id: 'b', label: 'Pin', onSelect: () => {} }]} trigger={(p) => <Button {...p}>More</Button>} />);
  screen.getByRole('button', { name: 'More' }).focus();
  await user.keyboard('{Enter}');
  await frame();
  const menu = screen.getByRole('menu', { name: 'Chat' });
  expect(menu).toHaveFocus();
  await user.keyboard('{ArrowDown}');
  expect(menu.getAttribute('aria-activedescendant')).toMatch(/opt-b$/);
});

it('a click away onto nothing gives focus back to the menu trigger', async () => {
  render(<><p>plain words</p><DropdownMenu label="Chat" entries={[{ kind: 'item', id: 'a', label: 'Rename', onSelect: () => {} }]} trigger={(p) => <Button {...p}>More</Button>} /></>);
  const trigger = screen.getByRole('button', { name: 'More' });
  fireEvent.click(trigger);
  await frame();
  fireEvent.mouseDown(screen.getByText('plain words'));
  (document.activeElement as HTMLElement | null)?.blur();
  await frame(); await frame();
  expect(screen.queryByRole('menu')).toBeNull();
  expect(trigger).toHaveFocus();
});

function DialogFromMenu() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <textarea aria-label="Message" />
      <DropdownMenu label="Chat" entries={[{ kind: 'item', id: 'r', label: 'Rename…', onSelect: () => setOpen(true) }]} trigger={(p) => <Button {...p}>More</Button>} />
      <Dialog open={open} onOpenChange={setOpen} title="Rename"><input aria-label="Name" /></Dialog>
    </>
  );
}
it('a dialog opened from a menu row gives focus back to the menu trigger when it closes', async () => {
  const user = userEvent.setup();
  render(<DialogFromMenu />);
  const trigger = screen.getByRole('button', { name: 'More' });
  trigger.focus();
  await user.keyboard('{Enter}');
  await frame();
  await user.keyboard('{Enter}');
  await frame();
  expect(screen.getByRole('dialog', { name: 'Rename' })).toBeInTheDocument();
  await user.keyboard('{Escape}');
  await frame();
  expect(trigger).toHaveFocus();
});

function PopoverHost() {
  const [open, setOpen] = useState(false);
  const a = useRef<HTMLButtonElement>(null);
  return (
    <>
      <p>plain words</p>
      <button ref={a} type="button" onClick={() => setOpen(true)}>Open</button>
      <Popover open={open} onOpenChange={setOpen} anchorRef={a} label="Form"><input aria-label="Name" /></Popover>
    </>
  );
}
it('a popover closed by a click away on nothing gives focus back to its anchor', async () => {
  render(<PopoverHost />);
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  await frame();
  expect(screen.getByLabelText('Name')).toHaveFocus();
  fireEvent.mouseDown(screen.getByText('plain words'));
  (document.activeElement as HTMLElement | null)?.blur();
  await frame(); await frame();
  expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
});

function SpanAnchored() {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  return (
    <>
      <textarea aria-label="Message" />
      <span ref={anchor}><button type="button" aria-haspopup="menu" onClick={() => setOpen(true)}>More</button></span>
      {open ? <DropdownMenu label="More" anchorRef={anchor} open onOpenChange={(o) => { if (!o) setOpen(false); }} entries={[{ kind: 'item', id: 'a', label: 'Timeline', onSelect: () => {} }]} /> : null}
    </>
  );
}
it('a menu anchored on a wrapper (rendered only while open) gives focus back to the button that opened it, not the message box', async () => {
  const user = userEvent.setup();
  render(<SpanAnchored />);
  const more = screen.getByRole('button', { name: 'More' });
  more.focus();
  await user.keyboard('{Enter}');
  await frame();
  expect(screen.getByRole('menu', { name: 'More' })).toHaveFocus();
  await user.keyboard('{Escape}');
  await frame(); await frame(); await frame();
  expect(more).toHaveFocus();
});
