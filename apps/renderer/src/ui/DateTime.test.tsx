import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import { DateTime } from './DateTime';
import { addDays, formatDayLong, formatWhen, parseDay, toDay, weekStartsOn } from './dateTimeParse';

const NOW = new Date(2026, 10, 13, 14, 41, 0);
const LOCALE = 'en-GB';
const here = dirname(fileURLToPath(import.meta.url));

function renderField(props: Partial<ComponentProps<typeof DateTime>> = {}) {
  const onValueChange = vi.fn();
  const view = render(<DateTime label="When" value="2026-11-13T14:41" onValueChange={onValueChange} now={NOW} locale={LOCALE} {...props} />);
  return { ...view, onValueChange };
}

async function focusedDay(name: RegExp) {
  const cell = await screen.findByRole('gridcell', { name });
  await waitFor(() => expect(cell).toHaveFocus());
  return cell;
}

it('shows a locale date, not the stored stamp', () => {
  renderField();
  const input = screen.getByRole('combobox', { name: 'When' });
  expect(input).toHaveValue(formatWhen('2026-11-13T14:41', LOCALE, 'datetime'));
  expect(input).not.toHaveValue('2026-11-13T14:41');
  expect(formatWhen('2026-11-13T14:41', 'en-US', 'datetime')).not.toBe(formatWhen('2026-11-13T14:41', LOCALE, 'datetime'));
});

it('names the field, the calendar button and the open grid', () => {
  renderField({ defaultOpen: true });
  expect(screen.getByRole('combobox', { name: 'When' })).toHaveAttribute('aria-haspopup', 'dialog');
  expect(screen.getByRole('combobox', { name: 'When' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: 'Choose a date and time' })).toBeInTheDocument();
  expect(screen.getByRole('grid', { name: 'November 2026' })).toBeInTheDocument();
  expect(screen.getByRole('listbox', { name: 'Time' })).toBeInTheDocument();
  expect(document.querySelector('[data-kit="popover"]')).toHaveClass('animate-popup-in');
});

it('moves the highlighted day with the keyboard and commits on Enter', async () => {
  const user = userEvent.setup();
  const { onValueChange } = renderField({ defaultOpen: true });
  await focusedDay(/13 November 2026/);
  await user.keyboard('{ArrowRight}');
  expect(onValueChange).not.toHaveBeenCalled();
  await focusedDay(/14 November 2026/);
  await user.keyboard('{PageDown}');
  expect(onValueChange).not.toHaveBeenCalled();
  await focusedDay(/14 December 2026/);
  await user.keyboard('{PageUp}');
  await focusedDay(/14 November 2026/);
  await user.keyboard('{Shift>}{PageDown}{/Shift}');
  await focusedDay(/14 November 2027/);
  await user.keyboard('{Shift>}{PageUp}{/Shift}');
  await focusedDay(/14 November 2026/);
  const start = weekStartsOn(LOCALE);
  const cur = parseDay('2026-11-14')!;
  const back = (cur.getDay() - start + 7) % 7;
  await user.keyboard('{Home}');
  await focusedDay(new RegExp(formatDayLong(toDay(addDays(cur, -back)), LOCALE).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await user.keyboard('{End}');
  await focusedDay(new RegExp(formatDayLong(toDay(addDays(cur, -back + 6)), LOCALE).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  await user.keyboard('{Enter}');
  const committed = toDay(addDays(cur, -back + 6));
  expect(onValueChange).toHaveBeenCalledWith(`${committed}T14:41`);
  await waitFor(() => expect(screen.getByRole('listbox', { name: 'Time' })).toHaveFocus());
  await user.keyboard('{ArrowDown}{Enter}');
  expect(onValueChange).toHaveBeenLastCalledWith(`${committed}T15:00`);
});

it('Escape closes the calendar without committing a highlighted day', async () => {
  const user = userEvent.setup();
  const { onValueChange } = renderField({ defaultOpen: true });
  await focusedDay(/13 November 2026/);
  await user.keyboard('{ArrowRight}');
  expect(onValueChange).not.toHaveBeenCalled();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('grid')).not.toBeInTheDocument());
  expect(onValueChange).not.toHaveBeenCalled();
});

it('ArrowDown on the field opens the calendar', async () => {
  const user = userEvent.setup();
  renderField();
  await user.click(screen.getByRole('combobox', { name: 'When' }));
  await user.keyboard('{ArrowDown}');
  await focusedDay(/13 November 2026/);
});

it('does not submit a parent form on Enter', async () => {
  const user = userEvent.setup();
  const onSubmit = vi.fn();
  render(
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <DateTime label="When" value="2026-11-13T14:41" onValueChange={vi.fn()} now={NOW} locale={LOCALE} />
    </form>,
  );
  await user.click(screen.getByRole('combobox', { name: 'When' }));
  await user.keyboard('{Enter}');
  expect(onSubmit).not.toHaveBeenCalled();
});

it('hides the time list in date mode and stores a day', async () => {
  const user = userEvent.setup();
  const { onValueChange } = renderField({ mode: 'date', value: '2026-11-13', defaultOpen: true });
  expect(screen.queryByRole('listbox', { name: 'Time' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Choose a date' })).toBeInTheDocument();
  await focusedDay(/13 November 2026/);
  await user.keyboard('{ArrowRight}{Enter}');
  expect(onValueChange).toHaveBeenCalledWith('2026-11-14');
  await waitFor(() => expect(screen.queryByRole('grid')).not.toBeInTheDocument());
});

it('lets arrows cross an out-of-range day and refuses to commit it', async () => {
  const user = userEvent.setup();
  const { onValueChange } = renderField({ defaultOpen: true, min: '2026-11-13', max: '2026-11-20' });
  await focusedDay(/13 November 2026/);
  await user.keyboard('{ArrowLeft}');
  const blocked = await focusedDay(/12 November 2026/);
  expect(blocked).toHaveAttribute('aria-disabled', 'true');
  await user.keyboard('{Enter}');
  expect(onValueChange).not.toHaveBeenCalled();
  await user.click(screen.getByRole('gridcell', { name: /12 November 2026/ }));
  expect(onValueChange).not.toHaveBeenCalled();
});

it('commits the first allowed time when the current clock is out of range', async () => {
  const user = userEvent.setup();
  const { onValueChange } = renderField({ defaultOpen: true, min: '2026-11-14T18:00' });
  await focusedDay(/13 November 2026/);
  await user.keyboard('{ArrowRight}{Enter}');
  expect(onValueChange).toHaveBeenCalledWith('2026-11-14T18:00');
});

it('reads a typed stamp immediately, including one outside the range', () => {
  const { onValueChange } = renderField({ min: '2026-11-13T18:00' });
  const input = screen.getByRole('combobox', { name: 'When' });
  fireEvent.change(input, { target: { value: 'tomorr' } });
  expect(onValueChange).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'tomorrow 9am' } });
  expect(onValueChange).toHaveBeenCalledWith('2026-11-14T09:00');
  fireEvent.change(input, { target: { value: '2020-01-01T09:00' } });
  expect(onValueChange).toHaveBeenCalledWith('2020-01-01T09:00');
  expect(screen.getByRole('alert')).toHaveTextContent('Choose a time inside the range.');
  fireEvent.change(input, { target: { value: 'nope' } });
  fireEvent.blur(input);
  expect(screen.getByRole('alert')).toHaveTextContent('Could not read that. Try 14:30 or tomorrow 9am.');
});

it('keeps a caller marker so a change event still reaches the field', () => {
  const { onValueChange } = renderField({ markers: { 'data-snooze-time': '' } });
  const input = document.querySelector<HTMLInputElement>('[data-snooze-time]')!;
  fireEvent.change(input, { target: { value: '2026-11-14T09:00' } });
  expect(onValueChange).toHaveBeenCalledWith('2026-11-14T09:00');
});

it('clears the value when the field is emptied and reverts an unread draft on Escape', async () => {
  const user = userEvent.setup();
  const { onValueChange } = renderField();
  const input = screen.getByRole('combobox', { name: 'When' });
  fireEvent.change(input, { target: { value: '' } });
  expect(onValueChange).toHaveBeenCalledWith('');
  fireEvent.change(input, { target: { value: 'nope' } });
  await user.click(input);
  await user.keyboard('{Escape}');
  expect(input).toHaveValue(formatWhen('2026-11-13T14:41', LOCALE, 'datetime'));
});

it('picks a snooze shortcut', async () => {
  const user = userEvent.setup();
  const { onValueChange } = renderField({ quick: true, defaultOpen: true });
  expect(screen.getByRole('button', { name: 'This evening' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tomorrow morning' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Next week' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'In 1 hour' }));
  expect(onValueChange).toHaveBeenCalledWith('2026-11-13T15:41');
  await waitFor(() => expect(screen.queryByRole('grid')).not.toBeInTheDocument());
});

it('disables the field and draws no motion of its own', () => {
  renderField({ disabled: true, invalid: true });
  expect(screen.getByRole('combobox', { name: 'When' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Choose a date and time' })).toBeDisabled();
  expect(screen.getByRole('combobox', { name: 'When' })).toHaveAttribute('aria-invalid', 'true');
  const src = readFileSync(join(here, 'DateTime.tsx'), 'utf8');
  expect(src).not.toMatch(/animate-|transition-quick/);
  const css = readFileSync(join(here, '../styles.css'), 'utf8');
  expect(css).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*--idx-motion-popup-scale: 1/);
});
