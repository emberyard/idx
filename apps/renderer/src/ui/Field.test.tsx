import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { Field } from './Field';
import { Input } from './Input';

it('ties the label, the control and the help together by id', () => {
  render(<Field label="Name" help="Shown in the sidebar.">{(c) => <Input {...c} />}</Field>);
  const input = screen.getByLabelText('Name');
  expect(input).toHaveAttribute('aria-describedby');
  expect(document.getElementById(input.getAttribute('aria-describedby')!)).toHaveTextContent('Shown in the sidebar.');
  expect(input).not.toHaveAttribute('aria-invalid');
});
it('an error replaces the help, is announced, and marks the control invalid', () => {
  render(<Field label="Name" help="Help" error="Required">{(c) => <Input {...c} />}</Field>);
  const input = screen.getByLabelText('Name');
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('alert')).toHaveTextContent('Required');
  expect(screen.queryByText('Help')).toBeNull();
  expect(screen.getByRole('alert').className).toMatch(/text-danger-text/);
  expect(document.getElementById(input.getAttribute('aria-describedby')!)).toBe(screen.getByRole('alert'));
});
