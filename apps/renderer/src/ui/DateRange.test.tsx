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

/* ticket 1602: Apply / Cancel mode */
const applyMode = (onChange: (a: string, b: string) => void, presets: Array<{ id: string; label: string; range(): readonly [string, string] }> = []) => (
  <DateRange label="Range" from="2026-11-04" to="2026-12-03" open triggerLabel="4 Nov – 3 Dec 2026" onChange={onChange} maxDay="2026-12-03" apply={{ applyLabel: 'Apply', cancelLabel: 'Cancel', presets }} />
);

it('apply mode: clicking two days changes nothing until Apply, and Apply gives the two days in order', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(applyMode(onChange));
  await user.click(screen.getByRole('gridcell', { name: '2026-11-20' }));
  await user.click(screen.getByRole('gridcell', { name: '2026-11-10' }));
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.getByRole('textbox', { name: 'From' })).toHaveValue('10 Nov 2026');
  expect(screen.getByRole('textbox', { name: 'To' })).toHaveValue('20 Nov 2026');
  await user.click(screen.getByTestId('range-apply'));
  expect(onChange).toHaveBeenCalledWith('2026-11-10', '2026-11-20');
});

it('apply mode: Cancel closes without a change; typed dates are accepted and Enter applies; a preset applies at once', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const onOpenChange = vi.fn();
  const { rerender } = render(<DateRange label="Range" from="2026-11-04" to="2026-12-03" open onOpenChange={onOpenChange} triggerLabel="x" onChange={onChange} apply={{ applyLabel: 'Apply', cancelLabel: 'Cancel', presets: [{ id: 'p', label: 'Preset', range: () => ['2026-12-01', '2026-12-03'] as const }] }} />);
  await user.click(screen.getByTestId('range-cancel'));
  expect(onChange).not.toHaveBeenCalled();
  expect(onOpenChange).toHaveBeenCalledWith(false);
  const from = screen.getByRole('textbox', { name: 'From' });
  await user.clear(from);
  await user.type(from, '2 Nov 2026{Enter}');
  expect(onChange).toHaveBeenCalledWith('2026-11-02', '2026-12-03');
  onChange.mockClear();
  await user.click(screen.getByTestId('range-popover-p'));
  expect(onChange).toHaveBeenCalledWith('2026-12-01', '2026-12-03');
  rerender(<span />);
});
