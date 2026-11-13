import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DateRange, formatTypedDay, parseTypedDay } from './DateRange';

const around = new Date(2026, 0, 15);

it('rejects a typed day that is not on the calendar', () => {
  expect(parseTypedDay('2026-02-31', around)).toBeNull();
  expect(parseTypedDay('2026-02-29', around)).toBeNull();
  expect(parseTypedDay('2026-13-01', around)).toBeNull();
  expect(parseTypedDay('2026-01-00', around)).toBeNull();
  expect(parseTypedDay('2026-00-10', around)).toBeNull();
  expect(parseTypedDay('2024-02-29', around)?.getDate()).toBe(29);
  expect(parseTypedDay('2026-02-28', around)?.getDate()).toBe(28);
  expect(formatTypedDay('2026-02-31')).toBe('2026-02-31');
  expect(formatTypedDay('2026-02-28')).toBe('28 Feb 2026');
});

it('Apply ignores an impossible typed date', () => {
  const onChange = vi.fn();
  render(<DateRange label="Range" from="2026-02-01" to="2026-02-28" open triggerLabel="Feb" onChange={onChange} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'From' }), { target: { value: '2026-02-31' } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
  expect(onChange).not.toHaveBeenCalled();
});

it('arrowing past the right-hand month keeps that day on screen and focused', async () => {
  const user = userEvent.setup();
  render(<DateRange label="Range" from="2026-02-01" to="2026-03-31" open triggerLabel="Feb – Mar" onChange={() => {}} />);
  expect(screen.getByRole('grid', { name: 'Feb 2026' })).toBeInTheDocument();
  expect(screen.getByRole('grid', { name: 'Mar 2026' })).toBeInTheDocument();
  await user.click(screen.getByRole('gridcell', { name: '2026-03-31' }));
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('gridcell', { name: '2026-04-01' })).toHaveFocus();
});
