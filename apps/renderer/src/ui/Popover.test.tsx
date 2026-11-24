import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';
import { Popover } from './Popover';

function Host() {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={anchor} type="button" onClick={() => setOpen(true)}>Open</button>
      <Popover open={open} onOpenChange={setOpen} anchorRef={anchor} label="Filters"><input aria-label="Name" /><button type="button">Apply</button></Popover>
    </>
  );
}
it('moves focus inside when it opens and gives it back to the trigger on Esc', async () => {
  const user = userEvent.setup();
  render(<Host />);
  await user.click(screen.getByRole('button', { name: 'Open' }));
  const panel = await screen.findByRole('dialog', { name: 'Filters' });
  expect(panel).toHaveAttribute('data-kit', 'popover');
  expect(screen.getByLabelText('Name')).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
});
it('Tab cycles inside the dialog and Shift+Tab wraps the other way', async () => {
  const user = userEvent.setup();
  render(<><Host /><button type="button">Outside</button></>);
  await user.click(screen.getByRole('button', { name: 'Open' }));
  const name = screen.getByLabelText('Name');
  expect(name).toHaveFocus();
  await user.tab();
  expect(screen.getByRole('button', { name: 'Apply' })).toHaveFocus();
  await user.tab();
  expect(name).toHaveFocus();
  expect(screen.getByRole('dialog', { name: 'Filters' })).toBeInTheDocument();
  await user.tab({ shift: true });
  expect(screen.getByRole('button', { name: 'Apply' })).toHaveFocus();
});
it('closes on a press outside', async () => {
  const user = userEvent.setup();
  render(<><Host /><p>elsewhere</p></>);
  await user.click(screen.getByRole('button', { name: 'Open' }));
  await screen.findByRole('dialog');
  await user.click(screen.getByText('elsewhere'));
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('is the top layer: Esc closes the popover and leaves the dialog under it open', async () => {
  const user = userEvent.setup();
  function Both() {
    const [pop, setPop] = useState(true);
    const anchor = useRef<HTMLButtonElement>(null);
    return (
      <Dialog open onOpenChange={() => {}} title="Settings">
        <button ref={anchor} type="button">Anchor</button>
        <Popover open={pop} onOpenChange={setPop} anchorRef={anchor} label="Inner"><button type="button">Inside</button></Popover>
      </Dialog>
    );
  }
  render(<Both />);
  await screen.findByRole('dialog', { name: 'Inner' });
  await user.keyboard('{Escape}');
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument();
  expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull();
});

it('Escape calls the latest onOpenChange, and closes only the top popover', async () => {
  const user = userEvent.setup();
  const first = vi.fn();
  const second = vi.fn();
  function Hold({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
    const anchor = useRef<HTMLButtonElement>(null);
    return (
      <>
        <button ref={anchor} type="button">Anchor</button>
        <Popover open onOpenChange={onOpenChange} anchorRef={anchor} label="Panel"><button type="button">Inside</button></Popover>
      </>
    );
  }
  const view = render(<Hold onOpenChange={first} />);
  await screen.findByRole('dialog', { name: 'Panel' });
  view.rerender(<Hold onOpenChange={second} />);
  await user.keyboard('{Escape}');
  expect(second).toHaveBeenCalledWith(false);
  expect(first).not.toHaveBeenCalled();
  view.unmount();

  function Two() {
    const outer = useRef<HTMLButtonElement>(null);
    const inner = useRef<HTMLButtonElement>(null);
    const [outerOpen, setOuterOpen] = useState(true);
    const [innerOpen, setInnerOpen] = useState(true);
    return (
      <>
        <button ref={outer} type="button">Outer anchor</button>
        <Popover open={outerOpen} onOpenChange={setOuterOpen} anchorRef={outer} label="Outer">
          <button ref={inner} type="button">Inner anchor</button>
          <Popover open={innerOpen} onOpenChange={setInnerOpen} anchorRef={inner} label="Inner"><button type="button">Deep</button></Popover>
        </Popover>
      </>
    );
  }
  render(<Two />);
  await screen.findByRole('dialog', { name: 'Inner' });
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull();
  expect(screen.getByRole('dialog', { name: 'Outer' })).toBeInTheDocument();
});
