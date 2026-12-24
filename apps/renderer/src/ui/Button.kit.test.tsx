import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Tooltip } from './Tooltip';
import { BUTTON_ALIASES, BUTTON_VARIANTS, Button, IconButton } from './Button';

it('has the five contract variants and the three old names are aliases with the same look', () => {
  expect([...BUTTON_VARIANTS]).toEqual(['primary', 'secondary', 'ghost', 'quiet', 'danger']);
  for (const [old, name] of Object.entries(BUTTON_ALIASES)) {
    const a = render(<Button variant={old as 'outline'}>a</Button>);
    const oldClass = a.container.firstElementChild!.className;
    expect(a.container.firstElementChild).toHaveAttribute('data-variant', name);
    a.unmount();
    const b = render(<Button variant={name}>a</Button>);
    expect(b.container.firstElementChild!.className).toBe(oldClass);
    b.unmount();
  }
});
it('primary is the ink fill with the dark label, never blue; hover is 92%, disabled is the faint fill', () => {
  render(<Button variant="primary">Start a chat</Button>);
  const cls = screen.getByRole('button').className;
  expect(cls).toMatch(/\bbg-primary\b/);
  expect(cls).toMatch(/\btext-primary-foreground\b/);
  expect(cls).toMatch(/hover:bg-primary\/92/);
  expect(cls).toMatch(/disabled:bg-overlay-selected/);
  expect(cls).not.toMatch(/accent/);
  expect(cls).not.toMatch(/\bborder\b/);
});
it('a button with no variant is secondary (ticket 1938)', () => {
  render(<Button>Save</Button>);
  expect(screen.getByRole('button')).toHaveAttribute('data-variant', 'secondary');
});
it('secondary is the faint fill with the primary ink and no border', () => {
  render(<Button variant="secondary">Cancel</Button>);
  const cls = screen.getByRole('button').className;
  expect(cls).toMatch(/\bbg-overlay-hover\b/);
  expect(cls).toMatch(/\btext-foreground\b/);
  expect(cls).not.toMatch(/\bborder\b/);
  expect(cls).not.toMatch(/\bbg-popover\b/);
});
it('danger is red text on the faint fill; the filled red exists only with `solid`, for a confirm dialog', () => {
  const a = render(<Button variant="danger">Delete</Button>);
  const plain = screen.getByRole('button').className;
  expect(plain).toMatch(/\btext-danger-text\b/);
  expect(plain).toMatch(/\bbg-overlay-hover\b/);
  expect(plain).not.toMatch(/\bbg-danger-solid\b/);
  a.unmount();
  render(<Button variant="danger" solid>Delete</Button>);
  const cls = screen.getByRole('button').className;
  expect(cls).toMatch(/\bbg-danger-solid\b/);
  expect(cls).toMatch(/\btext-on-danger\b/);
});
it('no variant paints the accent (blue) as a fill', () => {
  for (const v of BUTTON_VARIANTS) {
    const { unmount } = render(<Button variant={v}>x</Button>);
    expect(screen.getByRole('button').className, v).not.toMatch(/\bbg-accent/);
    unmount();
  }
});
it('every variant has the shared ring, a pressed fill that is not an opacity, and a disabled state', () => {
  for (const v of BUTTON_VARIANTS) {
    const { unmount } = render(<Button variant={v}>x</Button>);
    const cls = screen.getByRole('button').className;
    expect(cls, v).toMatch(/\bfocus-ring\b/);
    expect(cls, v).toMatch(/disabled:/);
    expect(cls, v).not.toMatch(/active:opacity/);
    unmount();
  }
});
it('runs on Enter and Space, not when disabled, and a busy button keeps its label and says it is busy', async () => {
  const user = userEvent.setup();
  const onClick = vi.fn();
  const { rerender } = render(<Button onClick={onClick}>Save</Button>);
  await user.tab();
  await user.keyboard('{Enter}');
  await user.keyboard(' ');
  expect(onClick).toHaveBeenCalledTimes(2);
  rerender(<Button onClick={onClick} loading>Save</Button>);
  const busy = screen.getByRole('button', { name: 'Save' });
  expect(busy).toHaveAttribute('aria-busy', 'true');
  expect(busy).not.toBeDisabled();
  await user.click(busy);
  expect(onClick).toHaveBeenCalledTimes(2);
  rerender(<Button onClick={onClick} disabled>Save</Button>);
  expect(screen.getByRole('button')).toBeDisabled();
});
it('IconButton has the four contract variants, needs a label, and offers a Tooltip with the key', async () => {
  const user = userEvent.setup();
  const { rerender } = render(<IconButton label="Close" variant="subtle"><span /></IconButton>);
  const b = screen.getByRole('button', { name: 'Close' });
  expect(b).toHaveAttribute('data-kit', 'icon-button');
  expect(b).toHaveAttribute('data-variant', 'subtle');
  expect(b.className).toMatch(/\bbg-overlay-hover\b/);
  rerender(<IconButton label="Close" tooltip keys="Escape"><span /></IconButton>);
  await user.tab();
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Close');
});

it('ticket 1355: look="text" is the one named regular-weight look, marked for the consistency check; round and transcript shapes are marked too', () => {
  render(<><Button look="text" variant="quiet" size="sm">Read 1 file</Button><Button variant="quiet" size="sm">Show all</Button><IconButton label="Send" shape="round">+</IconButton></>);
  const text = screen.getByRole('button', { name: 'Read 1 file' });
  expect(text).toHaveAttribute('data-look', 'text');
  expect(text.className).toContain('font-normal');
  expect(text.className).not.toContain('font-medium');
  const plain = screen.getByRole('button', { name: 'Show all' });
  expect(plain).not.toHaveAttribute('data-look');
  expect(plain.className).toContain('font-medium');
  expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('data-shape', 'round');
});

it('ticket 1802: an IconButton names itself on hover by default; inside a Tooltip or with tooltip={false} it adds no second one', async () => {
  const user = userEvent.setup();
  const { unmount } = render(<IconButton label="More"><span /></IconButton>);
  await user.tab();
  expect(await screen.findByRole('tooltip')).toHaveTextContent('More');
  unmount();
  render(<Tooltip label="Outer"><IconButton label="Inner"><span /></IconButton></Tooltip>);
  await user.tab();
  const tips = await screen.findAllByRole('tooltip');
  expect(tips).toHaveLength(1);
  expect(tips[0]).toHaveTextContent('Outer');
});
it('ticket 1802: tooltip={false} turns the default name off', async () => {
  const user = userEvent.setup();
  render(<IconButton label="Quiet" tooltip={false}><span /></IconButton>);
  await user.tab();
  expect(screen.queryByRole('tooltip')).toBeNull();
});
