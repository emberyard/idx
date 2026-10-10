import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Listbox, moveActive } from './Listbox';

const options = [{ id: 'a', label: 'greet.js', group: 'Files' }, { id: 'b', label: 'README.md', group: 'Files' }];
it('moveActive wraps', () => {
  expect(moveActive(options, 'b', 1)).toBe('a');
  expect(moveActive(options, null, 1)).toBe('a');
  expect(moveActive([], null, 1)).toBeNull();
});
it('renders options with selection state and empty text', async () => {
  const onSelect = vi.fn();
  const { rerender } = render(<Listbox id="lb" label="Files" options={options} activeId="b" onActiveChange={() => {}} onSelect={onSelect} emptyText="No files" />);
  expect(screen.getByRole('option', { name: 'README.md' })).toHaveAttribute('aria-selected', 'true');
  await userEvent.click(screen.getByRole('option', { name: 'greet.js' }));
  expect(onSelect).toHaveBeenCalledWith('a');
  rerender(<Listbox id="lb" label="Files" options={[]} activeId={null} onActiveChange={() => {}} onSelect={onSelect} emptyText="No files" />);
  expect(screen.getByText('No files')).toBeInTheDocument();
});
