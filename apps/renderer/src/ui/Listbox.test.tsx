import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Listbox, moveActive } from './Listbox';

const options = [{ id: 'a', label: 'greet.js', group: 'Files' }, { id: 'b', label: 'README.md', group: 'Files' }];
it('moveActive wraps', () => {
  expect(moveActive(options, 'b', 1)).toBe('a');
  expect(moveActive(options, null, 1)).toBe('a');
  expect(moveActive([], null, 1)).toBeNull();
  expect(moveActive([{ id: 'a', label: 'A', disabled: true }, { id: 'b', label: 'B' }], 'a', 1)).toBe('b');
});
it('renders options with selection state and empty text', async () => {
  const onSelect = vi.fn();
  const { rerender } = render(<Listbox id="lb" label="Files" options={options} activeId="b" onActiveChange={() => {}} onSelect={onSelect} emptyText="No files" />);
  expect(screen.getByRole('option', { name: 'README.md' })).toHaveAttribute('aria-selected', 'true');
  await userEvent.click(screen.getByRole('option', { name: 'greet.js' }));
  expect(onSelect).toHaveBeenCalledWith('a');
  rerender(<Listbox id="lb" label="Files" options={[{ id: 'x', label: 'Locked', disabled: true }]} activeId={null} onActiveChange={() => {}} onSelect={onSelect} emptyText="" />);
  await userEvent.click(screen.getByRole('option', { name: 'Locked' }));
  expect(onSelect).toHaveBeenCalledTimes(1);
  rerender(<Listbox id="lb" label="Files" options={[]} activeId={null} onActiveChange={() => {}} onSelect={onSelect} emptyText="No files" />);
  expect(screen.getByText('No files')).toBeInTheDocument();
  expect(document.getElementById('lb')).toHaveAttribute('role', 'listbox');
});
it('accepts focus and names the active option when tabIndex is set', async () => {
  const onKeyDown = vi.fn();
  render(<Listbox id="lb" label="Time" tabIndex={0} onKeyDown={onKeyDown} options={options} activeId="a" onActiveChange={() => {}} onSelect={() => {}} emptyText="" />);
  const list = screen.getByRole('listbox', { name: 'Time' });
  expect(list).toHaveAttribute('tabindex', '0');
  expect(list).toHaveAttribute('aria-activedescendant', 'lb-opt-a');
  list.focus();
  await userEvent.keyboard('{ArrowDown}');
  expect(onKeyDown).toHaveBeenCalled();
});
it('keeps the label visible when a long description (a project path) shares the row', () => {
  render(<Listbox id="lb" label="Projects" activeId={null} onActiveChange={() => {}} onSelect={() => {}} emptyText=""
    options={[{ id: 'p', label: 'website', description: '/a/very/long/path/'.repeat(20) }]} />);
  // The label never shrinks (capped at 3/5 of the row); the description takes the remaining space and ellipsizes.
  expect(screen.getByText('website').className).toMatch(/\bshrink-0\b/);
  expect(screen.getByText(/very\/long/).className).toMatch(/\bflex-1\b.*\btruncate\b/);
});
it('never cuts the meta mid-word: it keeps its width and does not truncate', () => {
  render(<Listbox id="lb" label="Needs you" activeId={null} onActiveChange={() => {}} onSelect={() => {}} emptyText=""
    options={[{ id: 'a', label: 'Allow the deploy', description: 'x'.repeat(200), meta: 'Medium risk · 2m' }]} />);
  const meta = screen.getByText('Medium risk · 2m');
  expect(meta.className).toMatch(/\bshrink-0\b/);
  expect(meta.className).toMatch(/\bwhitespace-nowrap\b/);
  expect(meta.className).not.toMatch(/\btruncate\b/);
});
it('ticket 1388: a mouse move at the same position (the rows scrolled under a still pointer) does not move the highlight; a real move does', () => {
  const onActiveChange = vi.fn();
  render(<Listbox id="lb" label="Files" options={options} activeId="a" onActiveChange={onActiveChange} onSelect={() => {}} emptyText="" />);
  const a = screen.getByRole('option', { name: 'greet.js' });
  const b = screen.getByRole('option', { name: 'README.md' });
  fireEvent.mouseMove(a, { clientX: 40, clientY: 50 });
  expect(onActiveChange).not.toHaveBeenCalled(); // already active
  fireEvent.mouseMove(b, { clientX: 40, clientY: 50 }); // same spot: a row slid under the pointer
  expect(onActiveChange).not.toHaveBeenCalled();
  fireEvent.mouseMove(b, { clientX: 44, clientY: 52 }); // the pointer moved
  expect(onActiveChange).toHaveBeenCalledWith('b');
});
it('moving the pointer over a disabled option does not make it active', () => {
  const onActiveChange = vi.fn();
  render(<Listbox id="lb" label="Files" options={[{ id: 'a', label: 'A' }, { id: 'lock', label: 'Locked', disabled: true }]} activeId="a" onActiveChange={onActiveChange} onSelect={() => {}} emptyText="" />);
  fireEvent.mouseMove(screen.getByRole('option', { name: 'Locked' }), { clientX: 5, clientY: 5 });
  expect(onActiveChange).not.toHaveBeenCalled();
});
