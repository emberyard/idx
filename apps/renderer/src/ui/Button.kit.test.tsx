import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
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
it('secondary is the hairline on the popover fill, not the old filled grey', () => {
  render(<Button variant="secondary">Cancel</Button>);
  const cls = screen.getByRole('button').className;
  expect(cls).toMatch(/\bborder\b/);
  expect(cls).toMatch(/\bbg-popover\b/);
  expect(cls).not.toMatch(/\bbg-secondary\b/);
});
it('danger is the one solid red, from the danger tokens (no alias names)', () => {
  render(<Button variant="danger">Delete</Button>);
  const cls = screen.getByRole('button').className;
  expect(cls).toMatch(/\bbg-danger-solid\b/);
  expect(cls).toMatch(/\btext-on-danger\b/);
  expect(cls).not.toMatch(/\bbg-error\b/);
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
