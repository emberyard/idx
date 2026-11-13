import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Row } from './Row';

it('is one button: Enter and Space run it, the title is its name, and it takes the inset focus ring', async () => {
  const user = userEvent.setup();
  const onClick = vi.fn();
  render(<Row title="Release notes" meta="2m" onClick={onClick} />);
  const btn = screen.getByRole('button', { name: /Release notes/ });
  expect(btn.className).toMatch(/\bfocus-ring-inset\b/);
  await user.tab();
  expect(btn).toHaveFocus();
  await user.keyboard('{Enter}');
  await user.keyboard(' ');
  expect(onClick).toHaveBeenCalledTimes(2);
});
it('is a link when it has an href, and a plain div with nothing clickable otherwise', () => {
  const { rerender, container } = render(<Row title="Docs" href="#docs" />);
  expect(screen.getByRole('link', { name: 'Docs' })).toBeInTheDocument();
  rerender(<Row title="Docs" />);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
  expect(container.querySelector('[data-kit="row"]')).not.toHaveAttribute('data-interactive');
});
it('marks selected (aria-current, or aria-pressed for a selectable row) and keeps disabled out of reach', () => {
  const { rerender } = render(<Row title="One" selected onClick={() => {}} />);
  expect(screen.getByRole('button')).toHaveAttribute('aria-current', 'true');
  rerender(<Row title="One" variant="selectable" selected onClick={() => {}} />);
  expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true');
  rerender(<Row title="One" disabled onClick={() => {}} />);
  expect(screen.getByRole('button')).toBeDisabled();
});
it('a disabled link stays a link, leaves the tab order, and does not activate', async () => {
  const user = userEvent.setup();
  const onClick = vi.fn();
  render(<><button type="button">Before</button><Row title="Docs" href="#docs" disabled controlProps={{ onClick }} /></>);
  const link = screen.getByRole('link', { name: 'Docs' });
  expect(link).toHaveAttribute('href', '#docs');
  expect(link).toHaveAttribute('aria-disabled', 'true');
  expect(link).toHaveAttribute('tabindex', '-1');
  await user.tab();
  expect(screen.getByRole('button', { name: 'Before' })).toHaveFocus();
  await user.tab();
  expect(link).not.toHaveFocus();
  fireEvent.click(link);
  expect(onClick).not.toHaveBeenCalled();
});
it('puts trailing actions beside the control (never inside it) and shows them on hover or focus without reserving width', () => {
  const { container } = render(<Row title="Chat" onClick={() => {}} trailing={<button type="button">More</button>} />);
  const trailing = container.querySelector('[data-row-trailing]')!;
  expect(container.querySelector('button')!.contains(trailing)).toBe(false);
  expect(trailing.className).toMatch(/group-hover\/row:opacity-100/);
  expect(trailing.className).toMatch(/group-focus-within\/row:opacity-100/);
  expect(trailing.className).toMatch(/\babsolute\b/);
});
it('swaps the leading glyph for a loader and says it is busy', () => {
  const { container } = render(<Row title="Fetching" leading={<svg data-testid="g" />} loading onClick={() => {}} />);
  expect(screen.queryByTestId('g')).toBeNull();
  expect(container.querySelector('[data-loader-mark]')).not.toBeNull();
  expect(screen.getByRole('button')).toHaveAttribute('aria-busy', 'true');
});
it('sizes by the polish rule: 28 list, 32 nav and settings, 40 two-line', () => {
  const { container, rerender } = render(<Row title="a" size="sm" />);
  const ctl = () => container.querySelector('[data-kit="row"] > div, [data-kit="row"] > button')!;
  expect(ctl().className).toMatch(/\bmin-h-control-sm\b/);
  rerender(<Row title="a" size="md" />);
  expect(ctl().className).toMatch(/\bmin-h-control\b/);
  rerender(<Row title="a" size="lg" description="more" />);
  expect(ctl().className).toMatch(/\bmin-h-10\b/);
});
