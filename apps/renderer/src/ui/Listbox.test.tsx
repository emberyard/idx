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
it('keeps the label visible when a long description (a project path) shares the row', () => {
  render(<Listbox id="lb" label="Projects" activeId={null} onActiveChange={() => {}} onSelect={() => {}} emptyText=""
    options={[{ id: 'p', label: 'website', description: '/a/very/long/path/'.repeat(20) }]} />);
  // The label never shrinks (capped at 3/5 of the row); the description takes the remaining space and ellipsizes.
  expect(screen.getByText('website').className).toMatch(/\bshrink-0\b/);
  expect(screen.getByText(/very\/long/).className).toMatch(/\bflex-1\b.*\btruncate\b/);
});

it('moving the pointer over a disabled option does not make it active', () => {
  const onActiveChange = vi.fn();
  render(<Listbox id="lb" label="Files" options={[{ id: 'a', label: 'A' }, { id: 'lock', label: 'Locked', disabled: true }]} activeId="a" onActiveChange={onActiveChange} onSelect={() => {}} emptyText="" />);
  fireEvent.mouseMove(screen.getByRole('option', { name: 'Locked' }));
  expect(onActiveChange).not.toHaveBeenCalled();
});
