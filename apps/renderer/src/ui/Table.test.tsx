import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { SortTh, Table, Td, Th, Tr } from './Table';

const sample = (extra = {}) => (
  <Table label="Costs" {...extra}>
    <thead><tr><Th sticky>Chat</Th><Th numeric>Cost</Th></tr></thead>
    <tbody><Tr><Td sticky>One</Td><Td numeric>$1.20</Td></Tr><Tr aria-selected><Td>Two</Td><Td numeric>$0.40</Td></Tr></tbody>
  </Table>
);
it('is a real table with column headers, a right-aligned tabular number column and a sticky first column', () => {
  render(sample());
  const t = screen.getByRole('table', { name: 'Costs' });
  expect(within(t).getAllByRole('columnheader')).toHaveLength(2);
  expect(screen.getByText('$1.20').className).toMatch(/\btext-right\b.*\btabular-nums\b|\btabular-nums\b.*\btext-right\b/);
  expect(screen.getByText('One').className).toMatch(/\bsticky\b/);
});
it('draws only the outer edge and horizontal hairlines, with 28 or 36 rows', () => {
  const { container, rerender } = render(sample());
  const table = container.querySelector('table')!;
  expect(table.className).toMatch(/border-collapse/);
  expect(table.className).not.toMatch(/divide-x|border-x|\[&_td\]:border-l/);
  expect(table.className).toMatch(/\[&_tr\]:min-h-control-sm/);
  rerender(sample({ size: 'md' }));
  expect(container.querySelector('table')!.className).toMatch(/\[&_tr\]:min-h-row-slim/);
  expect(screen.getByText('One').className).toMatch(/whitespace-normal/);
  expect(screen.getByText('One').className).toMatch(/overflow-wrap:anywhere/);
});
it('a sortable header is a button with aria-sort that sorts from the keyboard', async () => {
  const user = userEvent.setup();
  const onSort = vi.fn();
  render(<Table label="S" variant="sortable"><thead><tr><SortTh sort="ascending" onSort={onSort}>Name</SortTh></tr></thead><tbody /></Table>);
  expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'ascending');
  await user.tab();
  expect(screen.getByRole('button', { name: 'Name' })).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(onSort).toHaveBeenCalled();
});
it('rows take a hover and a selected fill', () => {
  render(sample());
  expect(screen.getAllByRole('row')[2]!.className).toMatch(/aria-selected:bg-overlay-selected/);
  expect(screen.getAllByRole('row')[1]!.className).toMatch(/hover:bg-overlay-hover/);
});
